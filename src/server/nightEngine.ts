import {
  BOW_MS, CALL_MS, DAWN_MS, LOOK_MS, PEEK_MS, TAKE_MS, calledStep, drawKin, isCalled, nightPlan, nightSight,
  type Kin, type NightStep,
} from "../shared/night";
import type { PrivateNight, PublicNight, RoleKey } from "../shared/game";
import type { RoomInternal } from "./roomTypes";

export const NIGHT_ACTION_MS: Record<NightStep, number> = {
  peek: PEEK_MS, bow: BOW_MS, evil: CALL_MS, gun: TAKE_MS, merlin: CALL_MS, percival: CALL_MS, kin: CALL_MS,
  together: CALL_MS, dawn: DAWN_MS,
};

export const STEP_LABEL: Record<NightStep, string> = {
  peek: "入夜 · 看牌", bow: "入夜 · 低头", evil: "渡鸦点名 · 藏锋者", gun: "渡鸦点名 · 刺客取枪",
  merlin: "渡鸦点名 · 梅林", percival: "渡鸦点名 · 派西维尔", kin: "渡鸦点名 · 平民", together: "入夜 · 抬头", dawn: "天亮",
};

export interface NightInternal {
  plan: NightStep[];
  index: number;
  /** "peek": done = looked at the card. "bow": done = lowered their head. Calls: raised = head is up. */
  done: string[];
  raised: string[];
  /** Raised before being called. Only the count is told at dawn, never the names. */
  restless: string[];
  /** Seats that left the room for good during the night: the table no longer waits for them. */
  gone: string[];
  kin: Kin;
  /** When the current window closes on its own. */
  dueAt: number;
  /** Set once every called player has raised: when their look ends and heads are laid back down. */
  lookUntil: number | null;
  /** Someone dropped: clocks stand still until every seat is back. */
  frozen: { wait: number; look: number | null } | null;
  turn: number;
}

export interface NightHooks {
  finish(room: RoomInternal): void;
  changed(room: RoomInternal): void;
}

export interface SavedNight {
  plan: NightStep[]; index: number; done: string[]; raised: string[]; restless: string[];
  kin: Kin; lowerIn: number | null; remaining: number; frozen: boolean; gone?: string[];
}

const gone = (room: RoomInternal, playerId: string) => !!room.night?.gone.includes(playerId);
const connected = (room: RoomInternal) => room.players.filter(player => player.connected && !gone(room, player.id));
const calledOn = (room: RoomInternal, step: NightStep) => room.players.filter(player => player.role && isCalled(step, player.role) && !gone(room, player.id));

/** Pure: the public half of the night. Call steps never say who has raised. */
export function publicNight(room: RoomInternal): PublicNight | null {
  const night = room.night;
  if (!night) return null;
  const step = night.plan[night.index];
  const waiting = step === "peek" || step === "bow";
  return {
    step, done: waiting ? [...night.done] : [], paused: night.frozen !== null,
    raised: calledStep(step) ? night.raised.length : 0, looking: calledStep(step) && night.lookUntil !== null,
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
  const looking = night.frozen === null && night.lookUntil !== null && Date.now() < night.lookUntil;
  const raised = called && looking && night.raised.includes(playerId);
  const sight = raised ? nightSight({ id: playerId, role: player.role }, room.players.map(p => ({ id: p.id, role: p.role as RoleKey })), night.kin) : null;
  return { called, raised, lit: sight?.lit ?? [], flame: sight?.flame ?? null };
}

/** A note can recall only a call whose shared viewing window has opened. */
export function notesRevealed(room: RoomInternal, playerId: string): boolean {
  const night = room.night;
  if (!night) return true;
  if (night.gone.includes(playerId)) return false;
  const role = room.players.find(candidate => candidate.id === playerId)?.role;
  if (!role) return false;
  return night.plan.some((step, index) => isCalled(step, role) &&
    (index < night.index || (index === night.index && night.lookUntil !== null)));
}

/**
 * Drives the opening night of one table. Only the room manager changes the
 * room; this class owns the clocks and schedules the wake-ups.
 */
export class NightEngine {
  private timer?: NodeJS.Timeout;

  constructor(private readonly hooks: NightHooks) {}

  begin(room: RoomInternal, random: () => number): void {
    const roles = room.players.map(player => player.role as RoleKey);
    const kin = drawKin(room.players.map(player => ({ id: player.id, role: player.role as RoleKey })), room.house ?? [], random);
    // Kept for the rest of the match so the "notes" rule can remind a villager who they met.
    room.kin = kin;
    room.night = { plan: nightPlan(roles, room.house ?? []), index: 0, done: [], raised: [], restless: [], gone: [], kin, dueAt: 0, lookUntil: null, frozen: null, turn: 1 };
    this.arm(room, NIGHT_ACTION_MS[room.night.plan[0]]);
  }

  private clear(): void { clearTimeout(this.timer); this.timer = undefined; }

  private arm(room: RoomInternal, ms: number): void {
    this.clear();
    const night = room.night;
    if (!night) return;
    const wait = Math.max(0, ms);
    night.dueAt = Date.now() + wait;
    const durationMs = Math.max(1, Math.round(wait));
    const timeout = setTimeout(() => {
      if (room.night?.turn !== turn || this.timer !== timeout) return;
      this.timer = undefined;
      this.expire(room);
    }, wait);
    timeout.unref?.();
    const turn = night.turn;
    this.timer = timeout;
    room.timer = { kind: "reveal", label: STEP_LABEL[night.plan[night.index]], deadline: night.dueAt, durationMs, timeout };
  }

  private look(room: RoomInternal): void {
    const night = room.night!;
    night.lookUntil = Date.now() + LOOK_MS;
    this.arm(room, LOOK_MS);
  }

  /** Returns false when the night is over and the room moved on. */
  private advance(room: RoomInternal): boolean {
    const night = room.night!;
    night.index += 1;
    night.done = [];
    night.raised = [];
    night.lookUntil = null;
    night.frozen = null;
    night.turn += 1;
    const next = night.plan[night.index];
    if (!next) { this.finish(room); return false; }
    this.arm(room, NIGHT_ACTION_MS[next]);
    return true;
  }

  private finish(room: RoomInternal): void {
    this.clear();
    room.night = undefined;
    room.timer = null;
    this.hooks.finish(room);
  }

  private expire(room: RoomInternal): void {
    const night = room.night;
    if (!night || night.frozen) return;
    const step = night.plan[night.index];
    night.turn += 1;
    if (calledStep(step) && night.lookUntil === null) {
      // The call closed and someone is still asleep: let everyone called see, so nobody loses their one look.
      for (const player of calledOn(room, step)) {
        if (player.connected && !night.raised.includes(player.id)) night.raised.push(player.id);
      }
      this.look(room);
    } else if (!this.advance(room)) return;
    this.hooks.changed(room);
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
      if (connected(room).every(candidate => night.done.includes(candidate.id))) { night.turn += 1; return { accepted: true, changed: this.advance(room) }; }
      return { accepted: true, changed: true };
    }

    if (!calledStep(step)) return { accepted: false, changed: false };
    if (action === "rise") {
      if (!player.role || !isCalled(step, player.role)) {
        // Raising out of turn: the raven's wing pushes the head back down. Only the count is remembered.
        if (!night.restless.includes(playerId)) { night.restless.push(playerId); return { accepted: true, changed: false }; }
        return { accepted: false, changed: false };
      }
      if (night.raised.includes(playerId) || night.lookUntil !== null) return { accepted: false, changed: false };
      night.raised.push(playerId);
      const called = calledOn(room, step).filter(candidate => candidate.connected);
      if (called.every(candidate => night.raised.includes(candidate.id))) {
        night.turn += 1;
        this.clear();
        this.look(room);
      }
      return { accepted: true, changed: true };
    }

    // "lower": putting your own head down is allowed at any time. The step only moves on once
    // nobody called is still looking, so one player cannot cut the look short for the others.
    if (!night.raised.includes(playerId)) return { accepted: true, changed: false };
    night.raised = night.raised.filter(id => id !== playerId);
    if (night.lookUntil !== null && !night.raised.some(id => calledOn(room, step).some(candidate => candidate.id === id))) {
      night.turn += 1;
      this.advance(room);
      return { accepted: true, changed: true };
    }
    return { accepted: true, changed: true };
  }

  /** A player dropped. A call stands still until they are back, so nobody misses their one look. */
  pause(room: RoomInternal): void {
    const night = room.night;
    if (!night || night.frozen) return;
    if (!room.players.some(player => !player.connected && !night.gone.includes(player.id))) return;
    const now = Date.now();
    night.frozen = {
      wait: Math.max(0, night.dueAt - now),
      look: night.lookUntil !== null ? Math.max(0, night.lookUntil - now) : null,
    };
    night.turn += 1;
    room.timer = null;
    this.clear();
  }

  /** Unfreeze once every seat is back. Safe to call on every reconnect. */
  resume(room: RoomInternal): void {
    const night = room.night;
    if (!night?.frozen) return;
    if (!room.players.every(player => player.connected || gone(room, player.id))) return;
    const frozen = night.frozen;
    night.frozen = null;
    night.turn += 1;
    if (frozen.look !== null) {
      night.lookUntil = Date.now() + frozen.look;
      this.arm(room, frozen.look);
    } else {
      night.lookUntil = null;
      this.arm(room, frozen.wait);
    }
  }

  /** After a server restore: everyone starts offline, so the clock is parked until all are back. */
  resumeRestored(room: RoomInternal, remainingMs: number): void {
    const night = room.night;
    if (!night) return;
    // A restored match starts with every seat offline, so the clock parks until everyone is back.
    night.frozen = { wait: Math.max(0, remainingMs), look: night.lookUntil !== null ? Math.max(0, remainingMs) : null };
    night.turn += 1;
    room.timer = null;
    this.clear();
    this.resume(room);
  }

  /**
   * A seat left the table for good. Nobody waits for them any more; if the step was only
   * waiting on them, it moves on (or the look begins) right away.
   */
  leave(room: RoomInternal, playerId: string): void {
    const night = room.night;
    if (!night || night.gone.includes(playerId)) return;
    night.gone.push(playerId);
    night.raised = night.raised.filter(id => id !== playerId);
    night.done = night.done.filter(id => id !== playerId);
    const step = night.plan[night.index];
    if (!calledStep(step)) {
      if (connected(room).every(player => night.done.includes(player.id))) { night.turn += 1; this.advance(room); return; }
    } else if (night.lookUntil === null) {
      const called = calledOn(room, step).filter(player => player.connected);
      if (called.length && called.every(candidate => night.raised.includes(candidate.id))) {
        night.turn += 1;
        this.clear();
        this.look(room);
      }
    } else {
      const called = calledOn(room, step);
      if (!night.raised.some(id => called.some(candidate => candidate.id === id))) {
        night.turn += 1;
        this.advance(room);
        return;
      }
    }
    this.resume(room);
  }

  cancel(room: RoomInternal): void {
    this.clear();
    room.night = undefined;
    if (room.timer?.kind === "reveal") room.timer = null;
  }

  view(room: RoomInternal, playerId: string): PrivateNight | null { return privateNight(room, playerId); }

  toSave(room: RoomInternal, now = Date.now()): SavedNight | null {
    const night = room.night;
    if (!night) return null;
    const waiting = night.frozen ? night.frozen.wait : Math.max(0, night.dueAt - now);
    const looking = night.frozen ? night.frozen.look : night.lookUntil === null ? null : Math.max(0, night.lookUntil - now);
    return {
      plan: [...night.plan], index: night.index, done: [...night.done], raised: [...night.raised], restless: [...night.restless], gone: [...night.gone],
      kin: structuredClone(night.kin), lowerIn: looking, remaining: looking ?? waiting, frozen: night.frozen !== null,
    };
  }

  fromSave(saved: SavedNight, room: RoomInternal): void {
    // A restored table starts with every seat offline: the night comes back parked until all are in.
    const remaining = Math.max(0, saved.remaining);
    const lowerIn = saved.lowerIn === null ? null : Math.max(0, saved.lowerIn);
    room.night = {
      plan: [...saved.plan], index: saved.index, done: [...saved.done], raised: [...saved.raised], restless: [...saved.restless],
      kin: structuredClone(saved.kin), gone: [...saved.gone ?? []], dueAt: 0, lookUntil: lowerIn === null ? null : Date.now() + lowerIn,
      frozen: { wait: remaining, look: lowerIn }, turn: 1,
    };
    room.timer = null;
  }
}
