import { brew, MEASURES, POURS, SIPS } from "../shared/drinks";
import { mustSit, near, seatSpot } from "../shared/floorPlan";
import type { RoomPhase } from "../shared/game";
import { SCENE_COOLDOWN_MS, SIP_COOLDOWN_MS, type CupState, type SceneEcho, type SceneOp, type TableScene } from "../shared/saloon";
import { GameError } from "../shared/errors";

/** Margin for the gap between the last reported position and the player's hand. */
const SLACK = .6;

interface Seat {
  cup: CupState | null;
  actedAt: number;
  sippedAt: number;
}

const copyCup = ({ mix, left }: CupState): CupState => ({ mix: [...mix], left });

/** Drinks are transient. A room snapshot sent to a joining player includes current glasses. */
export class RoomSaloon {
  private revision = 0;
  private seats = new Map<string, Seat>();

  view(): TableScene {
    const state = emptyScene(this.revision);
    for (const [id, seat] of this.seats) if (seat.cup) state.cups[id] = copyCup(seat.cup);
    return state;
  }

  cup(playerId: string): CupState | null {
    const cup = this.seats.get(playerId)?.cup;
    return cup ? copyCup(cup) : null;
  }

  drop(playerId: string): void {
    if (this.seats.get(playerId)?.cup) this.revision += 1;
    this.seats.delete(playerId);
  }

  clearCups(): void {
    if ([...this.seats.values()].some(seat => seat.cup)) this.revision += 1;
    this.seats.clear();
  }

  act(playerId: string, pos: { x: number; z: number }, op: SceneOp, now: number, phase: RoomPhase): SceneEcho {
    const seat = this.seats.get(playerId) ?? { cup: null, actedAt: -Infinity, sippedAt: -Infinity };
    if (now - seat.actedAt < SCENE_COOLDOWN_MS) throw new GameError("RATE_LIMITED", "慢一点。");
    if (op.op === "pour" || op.op === "put") {
      if (mustSit(phase)) throw new GameError("WRONG_PHASE", "请在可以离座时前往吧台。");
      if (!near("mix", pos.x, pos.z, SLACK)) throw new GameError("NOT_AUTHORIZED", "请先走到吧台旁。");
    }

    let echo: SceneEcho;
    switch (op.op) {
      case "pour": {
        if (seat.cup?.left) throw new GameError("REQUEST_CONFLICT", "手里已经有一杯了。");
        if (!Number.isInteger(op.pour) || op.pour < 0 || op.pour >= POURS.length) throw new GameError("INVALID_ACTION", "没有这瓶酒。");
        const mix = [...(seat.cup?.mix ?? []), op.pour];
        const full = mix.length === MEASURES;
        seat.cup = { mix, left: full ? SIPS : 0 };
        echo = full ? { k: "cup", playerId, cup: copyCup(seat.cup) } : { k: "pour", playerId, pour: op.pour };
        break;
      }
      case "sip": {
        if (!seat.cup?.left) throw new GameError("REQUEST_CONFLICT", "杯子里什么都没有。");
        if (now - seat.sippedAt < SIP_COOLDOWN_MS) throw new GameError("RATE_LIMITED", "一口一口来。");
        seat.sippedAt = now;
        const { mix } = seat.cup;
        const left = seat.cup.left - 1;
        const { kick, color } = brew(mix);
        seat.cup = left > 0 ? { mix, left } : null;
        echo = { k: "sip", playerId, left, kick, color, mix: [...mix] };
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
