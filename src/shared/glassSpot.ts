import { LANTERNS } from "./fixtures";
import { BAR, CASKS, ROOM, SIDE_TABLES, TABLE } from "./floorPlan";

// A point specifies the foot of a glass. Height comes from the same room geometry on both peers.
export type Surface = { h:number; contains:(x:number,z:number)=>boolean };
const circle=(cx:number,cz:number,r:number,h:number): Surface =>
  ({h,contains:(x:number,z:number)=>Math.hypot(cx-x,cz-z) <= r});
export const glassSurfaces: Surface[] = [
  {h:BAR.top,contains:(x:number,z:number)=>Math.abs(x)<BAR.east && z>=BAR.back && z<=BAR.front},
  circle(0,0,TABLE.radius-.08,TABLE.top),
  ...SIDE_TABLES.map(({x,z})=>circle(x,z,1.19,1.14)),
  ...CASKS.map(({x,z,r,h})=>circle(x,z,r-.09,h)),
  {h:0,contains:(x:number,z:number)=>x>ROOM.west+.18 && x<ROOM.east-.18 && z>ROOM.north+.18 && z<ROOM.south-.18
    && (Math.abs(x)>BAR.east+.12 || z>BAR.front+.12)},
].sort((a,b)=>b.h-a.h);
export const glassHeight = (x:number,z:number) =>
  LANTERNS.some(lamp=>Math.hypot(x-lamp.x,z-lamp.z)<.32) ? undefined :
    glassSurfaces.find(s=>s.contains(x,z))?.h;
// Main-table taps can slide a glass along the felt from the outer ring of chairs.
export const reachAt = (x:number,z:number) => Math.hypot(x,z)<=TABLE.radius-.08 ? TABLE.seat+1.1 : 2.65;
