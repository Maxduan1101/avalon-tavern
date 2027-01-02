import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { NIGHT_STEPS } from "../shared/night";
import type { Direction } from "./bartender";

describe("tavern voice assets", () => {
  it("ships only short public host lines and retains the upstream notices", () => {
    const dir = new URL("../../public/assets/", import.meta.url);
    const cues: Direction["cue"][] = [...NIGHT_STEPS, "allEvil", "team", "vote", "shuffle", "reject",
      "mission", "success", "fail", "speech", "assassin", "result"];
    const files = readdirSync(dir, { recursive: true }).map(String)
      .filter(p => /\.(mp3|ogg|wav|mid|flac|m4a|opus)$/i.test(p)).map(p => p.replaceAll("\\", "/"));
    expect(files.sort()).toEqual(cues.map(cue => "host/" + cue + ".m4a").sort());
    for (const file of files) {
      const bytes = readFileSync(new URL(file, dir));
      expect(bytes.toString("ascii", 4, 8)).toBe("ftyp");
      expect(bytes.length).toBeLessThan(64 * 1024);
    }
    expect(readFileSync(new URL("LICENSE.md", dir), "utf8")).toContain("MIT");
    expect(readFileSync(new URL("narration/NOTICE.md", dir), "utf8")).toContain("MiniMax");
  });
});
