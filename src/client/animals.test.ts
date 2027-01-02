import { afterEach, expect, it, vi } from "vitest";
import { HOUSE_AVATARS } from "../shared/tavern";

vi.mock("./icons",()=>({icon:()=>""}));

afterEach(()=>{
  vi.unstubAllEnvs();
  vi.resetModules();
});

it("keeps the house cast, previews and remote seats usable without optional art",async()=>{
  vi.stubEnv("VITE_ANIMAL_PACK","0");
  const { outfits, visibleOutfit } = await import("./animals");
  const { seatPortraitMarkup } = await import("./portraits");
  const { wardrobe } = await import("./tavernEntry");
  expect(outfits).toEqual(HOUSE_AVATARS);
  expect(visibleOutfit("penguin",3)).toBe("penguin");
  expect(visibleOutfit("pig",3)).toBe(HOUSE_AVATARS[3]);
  expect(seatPortraitMarkup(3,"","pig")).toBe(seatPortraitMarkup(3));
  const html = wardrobe("fox");
  expect(html).toContain('data-look="moss"');
  expect(html).not.toContain("/assets/animals/");
  expect(html.match(/data-avatar="/g)).toHaveLength(9);
});
