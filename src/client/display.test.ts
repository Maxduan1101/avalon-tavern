import { afterEach, describe, expect, it, vi } from "vitest";
import { defaults, display, readDisplay, renderRatio, saveDisplay, shadowSize } from "./display";

afterEach(() => {
  vi.unstubAllGlobals();
  saveDisplay(defaults);
});

describe("tavern display", () => {
  it("keeps the exact choice locally, including an explicit shadow override", () => {
    const items = new Map<string,string>();
    vi.stubGlobal("localStorage", { getItem: (k:string) => items.get(k), setItem: (k:string,v:string) => items.set(k,v) });
    saveDisplay({profile:"ultra", brightness:113, shadows:false});
    expect(readDisplay()).toEqual({profile:"ultra", brightness:113, shadows:false});
    saveDisplay(defaults);
    expect(readDisplay()).toEqual(defaults);
  });

  it("ignores damaged preferences, including inherited property names", () => {
    const getItem = vi.fn().mockReturnValueOnce("bad json")
      .mockReturnValueOnce('{"profile":"constructor","shadows":"false","brightness":-10}');
    vi.stubGlobal("localStorage",{getItem});
    expect(readDisplay()).toEqual(defaults);
    expect(readDisplay()).toEqual(defaults);
  });

  it("keeps working for the session if storage is unavailable", () => {
    vi.stubGlobal("localStorage", { setItem: () => { throw Error(); } });
    saveDisplay({profile:"high",brightness:105});
    expect(display.profile).toBe("high");
  });

  it.each([[false,1270,744,1],[true,390,844,3],[false,3840,2160,2]] as const)(
    "supersamples progressively while respecting pixel budgets (touch %s, %i×%i)", (coarse,width,height,dpr) => {
      const ratios = (["low","auto","high","ultra"] as const).map(id=>renderRatio(id,coarse,width,height,dpr,8192));
      for(let i=1;i<ratios.length;i++) expect(ratios[i]).toBeGreaterThan(ratios[i-1]);
      expect(width*height*ratios[3]**2).toBeLessThanOrEqual((coarse ? 3.45e6 : 8.9e6)+.01);
      expect(renderRatio("ultra",coarse,8120,240,dpr,4096)*8120).toBeLessThanOrEqual(4096);
    },
  );

  it("allows baked or dynamic shadowing independently of the selected density", () => {
    expect(shadowSize(defaults,true)).toBe(0);
    expect(shadowSize(defaults,false)).toBe(2048);
    expect(shadowSize({...defaults,profile:"low",shadows:true},false)).toBe(1024);
    expect(shadowSize({...defaults,profile:"ultra",shadows:false},false)).toBe(0);
    expect(shadowSize({...defaults,profile:"ultra"},false)).toBe(3072);
    expect(shadowSize({...defaults,profile:"ultra"},true)).toBe(2048);
  });
});
