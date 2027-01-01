import { describe, expect, it } from "vitest";
import { DECK, DASH_MS, PADS, advanceCourse, groundRoute, padAt, padCenter } from "./parkour";
import { along, decodeWalk, encodeWalk } from "./walkPlan";

describe("Tabletop course", () => {
  it("stops a grounded dash before the ledge even across a skipped frame", () => {
    const from={x:.5,y:.24}, to={x:.5,y:.456,circle:true,ms:DASH_MS};
    const stop=groundRoute(from,to);
    expect(stop.y).toBeCloseTo(.296,4);
    expect(stop.ms).toBeLessThan(DASH_MS);
    expect(padAt(stop)).toBe(-1);
    expect(groundRoute(stop,to).y).toBeCloseTo(stop.y);
    expect(groundRoute(from,{...to,circle:false}).y).toBe(to.y);
  });
  it("allows runners to leave a pad and jump to the next one", () => {
    PADS.forEach((pad,i)=>{
      const pos=padCenter(i);
      expect(padAt(pos)).toBe(i);
      expect(DECK+pad.h).toBeGreaterThan(DECK);
      const goal=padCenter((i+1)%3);
      const target={...goal,ms:560,circle:true};
      const edge=groundRoute(pos,target);
      expect(edge.ms).toBeGreaterThan(0);
      expect(edge.ms).toBeLessThan(target.ms);
      expect(padAt(edge)).toBe(-1);
      expect(padAt(along({origin:pos,target,at:0},560))).toBe((i+1)%3);
    });
  });
  it("only counts ordered landings and can start a fresh lap", () => {
    let next=0;
    for(const [pad,expected] of [[2,0],[0,1],[0,1],[2,1],[-1,1],[1,2],[2,3],[2,3],[0,1]]) {
      next=advanceCourse(next,pad);
      expect(next).toBe(expected);
    }
  });
  it("packs simultaneous dash and jump in the same walk packet", () => {
    const pose={x:.512,y:.476,dash:true,jump:true,seated:false,route:{x:.512,y:.26,ms:DASH_MS,circle:true}};
    const packet=encodeWalk(pose);
    expect(packet).toEqual([512,476,13,512,260,DASH_MS]);
    expect(decodeWalk(packet)).toEqual(pose);
    expect(encodeWalk({...pose,seated:true})).toEqual([512,476,3]);
  });
});
