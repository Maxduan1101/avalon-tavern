import {
  DAWN_MS, NIGHT_STEP_LABEL, calledStep, drawKin, isCalled, nightPlan, nightSight,
  type Kin, type NightStep,
} from "../shared/night";
import type { PrivateNight, PublicNight, RoleKey } from "../shared/game";
import type { RoomInternal } from "./roomTypes";

export interface NightInternal {
  plan: NightStep[];
  index: number;
  /** "peek": done = closed the card. "bow": done = lowered their head. Calls: raised = head is up. */
  done: string[];
  raised: string[];
  /** Raised before being called. Only the count is told at dawn, never the names. */
  restless: string[];
  /** Seats that left the room for good during the night: the table no longer waits for them. */
  gone: string[];
  kin: Kin;
  /** Once open, wait for every raised player to personally confirm they are done. */
  looking: boolean;
  frozen: boolean;
  /** Only dawn is a timed transition. Retain its remaining time across pauses. */
  dawnMs: number;
  turn: number;
}

export interface NightHooks {
  finish(room: RoomInternal): void;
}

export interface SavedNight {
  plan: NightStep[]; index: number; done: string[]; raised: string[]; restless: string[];
  kin: Kin; lowerIn: number | null; remaining: number; frozen: boolean; gone?: string[];
}

const gone = (room: RoomInternal, playerId: string) => !!room.night?.gone.includes(playerId);
const participants = (room: RoomInternal) => room.players.filter(player => !gone(room, player.id));
const calledOn = (room: RoomInternal, step: NightStep) => room.players.filter(player => player.role && isCalled(step, player.role) && !gone(room, player.id));

/** Pure: the public half of the night. Call steps never say who has raised. */
export function publicNight(room: RoomInternal): PublicNight | null {
  const night = room.night;
  if (!night) return null;
  const step = night.plan[night.index];
  const waiting = step === "peek" || step === "bow";
  return {
    step, done: waiting ? [...night.done] : [], paused: night.frozen,
    raised: calledStep(step) ? night.raised.length : 0, looking: night.looking,
    restless: step === "dawn" ? night.restless.length : 0,
  };
}

/** Pure: one player's half. Sight is empty until they raise their own head. */
export function privateNight(room: RoomInternal, playerId: string): PrivateNight | null {
  const night = room.night;
  const player = room.players.find(candidate => candidate.id === playerId);
  if (!night || !player?.role || night.gone.includes(playerId)) return null;
  const step = night.plan[night.index];
  if (!calledStep(step)) return null;
  const called = isCalled(step, player.role);
  const submitted = called && night.raised.includes(playerId);
  const raised = submitted && !night.frozen && night.looking;
  const sight = raised ? nightSight({ id: playerId, role: player.role }, room.players.map(p => ({ id: p.id, role: p.role as RoleKey })), night.kin) : null;
  return { called, raised, ...(submitted && !night.looking ? { waiting: true } : {}), lit: sight?.lit ?? [], flame: sight?.flame ?? null };
}

/** A note can recall only a call whose shared viewing window has opened. */
export function notesRevealed(room: RoomInternal, playerId: string): boolean {
  const night = room.night;
  if (!night) return true;
  if (night.gone.includes(playerId)) return false;
  const role = room.players.find(candidate => candidate.id === playerId)?.role;
  if (!role) return false;
  return night.plan.some((step, index) => isCalled(step, role) &&
    (index < night.index || (index === night.index && night.looking)));
}

/** Retain the v2 save format. A non-null lowerIn records an open look,
 * including in older timed snapshots. Never restore a player deadline. */
export function savedNight(room: RoomInternal, now = Date.now()) {
  const night = room.night!;
  return {
    plan: [...night.plan], index: night.index, done: [...night.done], raised: [...night.raised],
    restless: [...night.restless], gone: [...night.gone],
    kin: Object.fromEntries(Object.entries(night.kin).map(([key, list]) => [key, [...list]])),
    lowerIn: night.looking ? 0 : null, frozen: night.frozen,
    remaining: night.plan[night.index] === "dawn"
      ? room.timer ? Math.max(0, room.timer.deadline - now) : night.dawnMs
      : 0,
  };
}

export class NightEngine {
  constructor(private readonly hooks: NightHooks) {}

  begin(room: RoomInternal, random: () => number): void {
    const roles = room.players.map(player => player.role as RoleKey);
    const kin = drawKin(room.players.map(player => ({ id: player.id, role: player.role as RoleKey })), room.house ?? [], random);
    // Kept for the rest of the match so the "notes" rule can remind a villager who they met.
    room.kin = kin;
    room.night = { plan: nightPlan(roles, room.house ?? []), index: 0, done: [], raised: [], restless: [], gone: [], kin, dawnMs: DAWN_MS, looking: false, frozen: false, turn: 1 };

  }

  private clear(room: RoomInternal): void {
    if (room.timer?.kind !== "reveal") return;
    clearTimeout(room.timer.timeout);
    room.timer = null;
  }

  private dawn(room: RoomInternal, night: NightInternal): void {
    if (room.timer || night.frozen) return;
    const ms = night.dawnMs;
    const timeout = setTimeout(() => {
      if (room.night !== night || room.timer?.timeout !== timeout) return;
      this.cancel(room);
      this.hooks.finish(room);
    }, ms);
    timeout.unref?.();
    room.timer = { kind: "reveal", label: NIGHT_STEP_LABEL.dawn, deadline: Date.now() + ms, durationMs: Math.max(1, ms), timeout };
  }

  /** Re-evaluate on acknowledgment, permanent departure and reconnect.
   * A temporary disconnect must never shrink the set of required answers. */
  private settle(room: RoomInternal, night: NightInternal): void {
    if (night.frozen) return;
    for (;;) {
      const step = night.plan[night.index];
      if (step === "dawn") return this.dawn(room, night);
      if (step === "peek" || step === "bow") {
        if (participants(room).some(player => !night.done.includes(player.id))) return;
      } else {
        const called = calledOn(room, step);
        if (called.length) {
          if (!night.looking) {
            if (called.every(player => night.raised.includes(player.id))) {
              night.looking = true;
              night.turn++;
            }
            return;
          }
          if (night.raised.length) return;
        }
      }
      night.done = [];
      night.raised = [];
      night.looking = false;
      night.turn++;
      night.index++;
      // Defensive for older saved plans without a final transition.
      if (night.index === night.plan.length) night.plan.push("dawn");
    }
  }

  /** True when the action was accepted; false is a quiet "nothing to do", never revealed to others. */
  act(room: RoomInternal, playerId: string, action: "peek" | "bow" | "rise" | "lower"): { accepted: boolean; changed: boolean } {
    const night = room.night;
    const player = room.players.find(candidate => candidate.id === playerId);
    if (!night || !player?.connected || night.gone.includes(playerId)) return { accepted: false, changed: false };
    const step = night.plan[night.index];
    if (night.frozen) return { accepted: false, changed: false };

    if (action === "peek" || action === "bow") {
      if (step !== action) return { accepted: false, changed: false };
      if (night.done.includes(playerId)) return { accepted: true, changed: false };
      night.done.push(playerId);
      this.settle(room, night);
      return { accepted: true, changed: true };
    }

    if (!calledStep(step)) return { accepted: false, changed: false };
    if (action === "rise") {
      if (!player.role || !isCalled(step, player.role)) {
        // Raising out of turn: no sight is granted. Only the count is remembered.
        if (!night.restless.includes(playerId)) { night.restless.push(playerId); return { accepted: true, changed: false }; }
        return { accepted: false, changed: false };
      }
      if (night.raised.includes(playerId) || night.looking) return { accepted: false, changed: false };
      night.raised.push(playerId);
    } else {
      if (!night.raised.includes(playerId)) return { accepted: true, changed: false };
      night.raised = night.raised.filter(id => id !== playerId);
    }
    this.settle(room, night);
    return { accepted: true, changed: true };
  }

  pause(room: RoomInternal): void {
    const night = room.night;
    if (!night || night.frozen || participants(room).every(player => player.connected)) return;
    if (room.timer?.kind === "reveal") night.dawnMs = Math.max(0, room.timer.deadline - Date.now());
    night.frozen = true;
    night.turn++;
    this.clear(room);
  }

  resume(room: RoomInternal): void {
    const night = room.night;
    if (!night?.frozen || room.recovery || participants(room).some(player => !player.connected)) return;
    night.frozen = false;
    night.turn++;
    this.settle(room, night);
  }

  leave(room: RoomInternal, playerId: string): void {
    const night = room.night;
    if (!night || night.gone.includes(playerId)) return;
    night.gone.push(playerId);
    night.raised = night.raised.filter(id => id !== playerId);
    night.done = night.done.filter(id => id !== playerId);
    if (night.frozen) this.resume(room);
    else this.settle(room, night);
  }

  cancel(room: RoomInternal): void {
    this.clear(room);
    room.night = undefined;
  }

  view(room: RoomInternal, playerId: string): PrivateNight | null { return privateNight(room, playerId); }

  toSave(room: RoomInternal, now = Date.now()): SavedNight | null {
    return room.night ? savedNight(room, now) : null;
  }

  fromSave(saved: SavedNight, room: RoomInternal): void {
    room.night = {
      plan: [...saved.plan], index: saved.index, done: [...saved.done], raised: [...saved.raised], restless: [...saved.restless],
      kin: structuredClone(saved.kin), gone: [...saved.gone ?? []], looking: saved.lowerIn !== null,
      dawnMs: saved.plan[saved.index] === "dawn" ? saved.remaining : DAWN_MS, frozen: true, turn: 1,
    };
    room.timer = null;
  }
}
