import { LANTERNS } from "./fixtures";
import { describe,expect,it } from "vitest";
import { glassHeight } from "./glassSpot";
import { BAR, CASKS, SIDE_TABLES, TABLE, ROOM } from "./floorPlan";

describe("glass contact surfaces",()=>{
  it("resolves the highest solid surface in a column",()=>{
    expect(glassHeight(1.5,-8.7)).toBe(BAR.top);
    expect(glassHeight(TABLE.radius-.1,0)).toBe(TABLE.top);
    for(const {x,z} of SIDE_TABLES)expect(glassHeight(x,z)).toBe(1.14);
    for(const lamp of LANTERNS) expect(glassHeight(lamp.x,lamp.z)).toBeUndefined();
    for(const {x,z,h} of CASKS)expect(glassHeight(x,z)).toBe(h);
    expect(glassHeight(5,0)).toBe(0);
    expect(glassHeight(ROOM.west-1,0)).toBeUndefined();
    expect(glassHeight(1,BAR.back-1)).toBeUndefined();
  });
});
