import { seal } from "./drinkBook";
import { glassHeight, reachAt } from "../shared/glassSpot";
import { MEASURES, POURS, SIPS, type DrinkEffects } from "../shared/drinks";
import { ROOM, mustSit, near, seatSpot } from "../shared/floorPlan";
import { DEFAULT_FIXTURES, FIXTURES, canReachFixture } from "../shared/fixtures";
import type { RoomPhase } from "../shared/game";
import { SCENE_COOLDOWN_MS, SIP_COOLDOWN_MS, type CupState, type RestingGlass, type SceneEcho, type SceneOp, type TableScene } from "../shared/saloon";
import { GameError } from "../shared/errors";

/** Margin for the gap between the last reported position and the player's hand. */
const SLACK = .6;

interface Seat {
  cup: CupState | null;
  actedAt: number;
  sippedAt: number;
}

const copyCup = ({ mix, left, seal }: CupState): CupState => ({ mix: [...mix], left, ...(seal && {seal: {...seal}}) });
const copyGlass = (g: RestingGlass) => ({...g,cup:copyCup(g.cup)});
const copyEffects = ({ kinds, grade }: DrinkEffects): DrinkEffects => ({ kinds: [...kinds], grade });

/** Public snapshots include the live room's fixtures and glasses, independent of match state. */
export class RoomSaloon {
  private revision = 0;
  private placed = new Map<number,RestingGlass>();
  private seats = new Map<string, Seat>();
  private drinks = new Map<string, DrinkEffects>();
  private fixtures = new Set(DEFAULT_FIXTURES);
  private switchedAt = new Map<number, number>();

  constructor(saved?: TableScene["effects"]) {
    for (const [id, effects] of Object.entries(saved ?? {})) this.drinks.set(id, copyEffects(effects));
  }

  effects(playerId: string): DrinkEffects | undefined {
    const value = this.drinks.get(playerId);
    return value && copyEffects(value);
  }

  savedEffects(): TableScene["effects"] {
    if (!this.drinks.size) return;
    return Object.fromEntries(Array.from(this.drinks, ([id, value]) => [id, copyEffects(value)]));
  }

  view(): TableScene {
    const state = emptyScene(this.revision);
    const effects = this.savedEffects();
    if (effects) state.effects = effects;
    for (const [id, seat] of this.seats) if (seat.cup) state.cups[id] = copyCup(seat.cup);
    if (this.placed.size) state.placed = Array.from(this.placed.values(),copyGlass);
    if (this.fixtures.size !== DEFAULT_FIXTURES.length || DEFAULT_FIXTURES.some(id => !this.fixtures.has(id))) {
      state.fixtures = [...this.fixtures].sort((a, b) => a - b);
    }
    return state;
  }

  cup(playerId: string): CupState | null {
    const cup = this.seats.get(playerId)?.cup;
    return cup ? copyCup(cup) : null;
  }

  drop(playerId: string): void {
    if (this.drinks.delete(playerId) || this.seats.get(playerId)?.cup) this.revision += 1;
    this.seats.delete(playerId);
  }

  clearCups(): void {
    if (this.placed.size || [...this.seats.values()].some(seat => seat.cup)) this.revision += 1;
    this.placed.clear();
    this.seats.clear();
  }

  act(playerId: string, pos: { x: number; z: number }, op: SceneOp, now: number, phase: RoomPhase): SceneEcho {
    const seat = this.seats.get(playerId) ?? { cup: null, actedAt: -Infinity, sippedAt: -Infinity };
    if (now - seat.actedAt < SCENE_COOLDOWN_MS) throw new GameError("RATE_LIMITED", "慢一点。");
    if (op.op === "pour" || op.op === "put" || op.op === "glass") {
      if (mustSit(phase)) throw new GameError("WRONG_PHASE", "请在可以离座时前往吧台。");
      if (!near("mix", pos.x, pos.z, SLACK)) throw new GameError("NOT_AUTHORIZED", "请先走到吧台旁。");
    }

    let echo: SceneEcho;
    switch (op.op) {
      case "fixture": {
        const { id, on } = op;
        if (!Number.isInteger(id) || id < 0 || id >= FIXTURES.length || typeof on !== "boolean")
          throw new GameError("INVALID_ACTION", "开关指令无效。");
        if (mustSit(phase)) throw new GameError("WRONG_PHASE", "请在可以离座时再试。");
        if (pos.x < ROOM.west || pos.x > ROOM.east || pos.z < ROOM.north || pos.z > ROOM.south ||
            !canReachFixture(id, pos.x, pos.z, SLACK))
          throw new GameError("NOT_AUTHORIZED", "请再走近一点。");
        if (this.fixtures.has(id) === on) throw new GameError("REQUEST_CONFLICT", "已经有人操作过了。");
        // Two players at the same switch share its cooldown.
        if (now - (this.switchedAt.get(id) ?? -Infinity) < SCENE_COOLDOWN_MS)
          throw new GameError("RATE_LIMITED", "慢一点。");
        this.switchedAt.set(id, now);
        if (on) this.fixtures.add(id);
        else this.fixtures.delete(id);
        echo = { k: "fixture", id, on, playerId };
        break;
      }
      case "glass":
        if (seat.cup) throw new GameError("REQUEST_CONFLICT", "手里有杯子了。");
        seat.cup = {mix:[],left:0};
        echo = {k:"cup",playerId,cup:copyCup(seat.cup)};
        break;
      case "place": {
        if (mustSit(phase)) throw new GameError("WRONG_PHASE", "稍后再放。");
        if (!seat.cup) throw new GameError("REQUEST_CONFLICT", "手里没有杯子。");
        const x=Math.round(op.x*100)/100, z=Math.round(op.z*100)/100;
        if (glassHeight(x,z) === undefined || !(Math.hypot(pos.x-x,pos.z-z) <= reachAt(x,z)+SLACK))
          throw new GameError("NOT_AUTHORIZED", "够不着。");
        if (this.placed.size >= 32) throw new GameError("REQUEST_CONFLICT","杯子太多了，先收一杯吧。");
        for (const g of this.placed.values()) if (Math.hypot(g.x-x,g.z-z)<.29)
          throw new GameError("REQUEST_CONFLICT","这里有杯子了。");
        const glass = { id:this.revision+1, x,z, cup:seat.cup };
        this.placed.set(glass.id,glass);
        seat.cup = null;
        echo = {k:"place",playerId,glass:copyGlass(glass)};
        break;
      }
      case "collect": {
        if (mustSit(phase)) throw new GameError("WRONG_PHASE", "稍后再拿。");
        if (seat.cup) throw new GameError("REQUEST_CONFLICT", "手里有杯子了。");
        const g = this.placed.get(op.id);
        if (!g) throw new GameError("REQUEST_CONFLICT", "被人拿走了。");
        if (!(Math.hypot(pos.x-g.x,pos.z-g.z)<=reachAt(g.x,g.z)+SLACK)) throw new GameError("NOT_AUTHORIZED","够不着。");
        this.placed.delete(op.id);
        seat.cup = g.cup;
        echo = {k:"collect",playerId,id:op.id,cup:copyCup(g.cup)};
        break;
      }
      case "pour": {
        if (seat.cup?.left) throw new GameError("REQUEST_CONFLICT", "手里已经有一杯了。");
        if (!Number.isInteger(op.pour) || op.pour < 0 || op.pour >= POURS.length) throw new GameError("INVALID_ACTION", "没有这瓶酒。");
        const mix = [...(seat.cup?.mix ?? []), op.pour];
        const full = mix.length === MEASURES;
        seat.cup = full ? { mix, left:SIPS, seal:seal(mix) } : { mix, left:0 };
        echo = full ? { k: "cup", playerId, cup: copyCup(seat.cup) } : { k: "pour", playerId, pour: op.pour };
        break;
      }
      case "sip": {
        if (!seat.cup?.left) throw new GameError("REQUEST_CONFLICT", "杯子里什么都没有。");
        if (now - seat.sippedAt < SIP_COOLDOWN_MS) throw new GameError("RATE_LIMITED", "一口一口来。");
        seat.sippedAt = now;
        const { mix } = seat.cup;
        const left = seat.cup.left - 1;
        const { kick, color, grade } = seat.cup.seal!;
        const effects: DrinkEffects = this.drinks.get(playerId) ?? { kinds: [], grade };
        if (!effects.kinds.includes(kick)) effects.kinds.push(kick);
        if (grade > effects.grade) effects.grade = grade;
        this.drinks.set(playerId, effects);
        seat.cup = left > 0 ? { ...seat.cup, left } : null;
        echo = { k: "sip", playerId, left, kick, color, mix: [...mix], effects: copyEffects(effects) };
        break;
      }
      case "put":
        if (!seat.cup) throw new GameError("REQUEST_CONFLICT", "手里没有杯子。");
        seat.cup = null;
        echo = { k: "cup", playerId, cup: null };
        break;
      default:
        throw new GameError("INVALID_ACTION", "这里没有这个动作。");
    }
    seat.actedAt = now;
    this.seats.set(playerId, seat);
    this.revision += 1;
    return echo;
  }
}

export const emptyScene = (revision = 0): TableScene => ({ cups: {}, revision });

export const seatPoint = (index: number, count: number): { x: number; z: number } => {
  const { x, z } = seatSpot(index, Math.max(1, count));
  return { x, z };
};
