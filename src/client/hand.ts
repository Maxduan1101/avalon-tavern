import type { PublicRoomState } from "../shared/game";
import { getTimerRemainingMs } from "./viewHelpers";

/** One private coin toss per player and deal, shared by the meshes and keyboard controls.
 * This bit is never included in a network message or derived from a public seat number. */
export function privateOrder(toss = () => crypto.getRandomValues(new Uint8Array(1))[0] < 128) {
  let last = "", reversed = false;
  return (phase: string, player: string) => {
    const key = phase + "/" + player;
    if (last !== key) {
      const value = toss();
      last = key;
      reversed = value;
    }
    return reversed;
  };
}

export const reversedHand = privateOrder();

export function phaseAge(state: PublicRoomState) {
  const timer = state.timer;
  return timer ? Math.max(0, timer.durationMs - getTimerRemainingMs(timer.deadline)) : 0;
}
