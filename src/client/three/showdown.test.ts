import { describe, expect, it, vi } from "vitest";
import {
  dealDuration, missionResultDuration, revealedAt, SEAL_MS, spreadAt, TURN_MS, turnAt,
} from "../../shared/dealClock";
import { privateOrder } from "../hand";
import { revealLayout } from "./showdown";

describe("private choice and public reveal", () => {
  it("draws once per local hand and keeps the same order between renders", () => {
    const toss = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
    const first = privateOrder(toss);
    const other = privateOrder(() => false);
    expect(first("round-1", "a")).toBe(true);
    expect(other("round-1", "b")).toBe(false);
    expect(first("round-1", "a")).toBe(true);
    expect(first("round-2", "a")).toBe(false);
    expect(toss).toHaveBeenCalledTimes(2);
  });

  it.each([2, 5, 10])("collects and shuffles before turning %i cards one at a time", n => {
    const seats = Array.from({length: n}, (_, i) => 9 - i);
    expect(spreadAt(n)).toBe(SEAL_MS + dealDuration(10, {seats, collect: true}));
    for (let i = 0; i < n; i++) {
      const halfway = turnAt(n, i) + TURN_MS / 2;
      for (let j = 0; j < n; j++) {
        const {slide, flip} = revealLayout(n, j, halfway);
        expect(slide).toBe(1);
        expect(flip).toBe(j === i ? .5 : j < i ? 1 : 0);
      }
    }
    expect(revealLayout(n, n-1, revealedAt(n)).flip).toBe(1);
    expect(missionResultDuration(n) - revealedAt(n)).toBeGreaterThanOrEqual(2700);
  });
});
