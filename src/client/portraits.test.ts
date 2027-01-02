import { describe, expect, it } from "vitest";
import { portraitMarkup, rolePortraitCell, seatPortraitCell, seatPortraitMarkup } from "./portraits";
import { ROLE_DEFS, type RoleKey } from "../shared/game";

describe("Portrait atlas mapping", () => {
  it("provides a unique atlas cell for every role", () => {
    const cells = (Object.keys(ROLE_DEFS) as RoleKey[]).map(role => rolePortraitCell(role));
    expect(new Set(cells).size).toBe(8);
    expect([...cells].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });
  it("cycles nine public portraits across all ten seats independently of roles", () => {
    expect(Array.from({ length: 10 }, (_, i) => seatPortraitCell(i))).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 0]);
    expect(seatPortraitMarkup(4)).toBe(seatPortraitMarkup(0, "", "ice"));
    expect(seatPortraitMarkup(6)).toBe(seatPortraitMarkup(0, "", "snowcat"));
    expect(seatPortraitMarkup(7)).toBe(seatPortraitMarkup(0, "", "rose"));
    expect(seatPortraitMarkup(8)).toBe(seatPortraitMarkup(0, "", "blush"));
    expect(seatPortraitMarkup(9)).toBe(seatPortraitMarkup(0, "", "moss"));
  });
  it("uses a separate neutral atlas for all public seats", () => {
    for (let seat = 0; seat < 10; seat++) {
      expect(seatPortraitMarkup(seat)).toContain("public-portrait");
      expect(seatPortraitMarkup(seat)).not.toContain("portrait-guest");
    }
    expect(seatPortraitMarkup(0, "", "ice")).toContain("fumo-art");
    expect(seatPortraitMarkup(0, "", "penguin")).not.toContain("fumo-art");
    expect(seatPortraitMarkup(9)).toContain("--portrait-x:0%;--portrait-y:0%");
    expect(seatPortraitMarkup(0,"","pig")).toContain("/assets/animals/pig.png");
    expect(seatPortraitMarkup(3,"","goat")).toContain("/assets/animals/bull.png");
    expect(seatPortraitMarkup(8,"","shark")).toContain("/assets/animals/rhino.png");
    expect(seatPortraitMarkup(0, "", "penguin")).toContain("--portrait-x:100%;--portrait-y:50%");
    expect(seatPortraitMarkup(0, "", "snowcat")).toContain("--portrait-x:0%;--portrait-y:100%");
    expect(seatPortraitMarkup(0, "", "rose")).toContain("--portrait-x:50%;--portrait-y:100%");
    expect(seatPortraitMarkup(0, "", "blush")).toContain("--portrait-x:100%;--portrait-y:100%");
    expect(portraitMarkup(rolePortraitCell("merlin"))).not.toContain("portrait-guest");
  });
  it("provides stable male and female servant art without changing any other role", () => {
    expect(rolePortraitCell("servant", "male")).toBe(2);
    expect(rolePortraitCell("servant", "female")).toBe(8);
    expect(rolePortraitCell("servant", null)).toBe(2);
    expect(rolePortraitCell("servant")).toBe(2);
    expect(portraitMarkup(rolePortraitCell("servant", "female"))).toContain("portrait-guest");
    expect(rolePortraitCell("merlin", "female")).toBe(rolePortraitCell("merlin", "male"));
  });
});
