import type { Point, Route } from "./walkPlan";

export const HOP_MS = 560;
export const DASH_MS = 215;
export const DASH_COOLDOWN = 1200;
export const DECK = 1.16;
export const PADS = [
  {x:0, z:-1.4, r:.62, h:.27},
  {x:-1.47, z:.37, r:.64, h:.50},
  {x:.84, z:1.12, r:.63, h:.74},
] as const;

export function padCenter(i:number):Point {
  const p = PADS[i];
  return { x:.5+p.x/10, y:.5+p.z/10 };
}

export function padAt(p:Point) {
  return PADS.findIndex(({x,z,r}) => Math.hypot(10*p.x-5-x,10*p.y-5-z) <= r);
}

// Clip at the first raised edge, even when a dash crosses a whole pad in a
// single frame. Starting on a pad always allows running off it.
export function groundRoute(from:Point, to:Route):Route {
  if (!to.circle) return to;
  const dx=to.x-from.x, dy=to.y-from.y;
  const d2=dx*dx+dy*dy;
  if (d2 < 1e-10) return to;
  let t=1;
  for (let i=0;i<PADS.length;i++) {
    const center=padCenter(i);
    const x=center.x-from.x, y=center.y-from.y;
    const c=x*x+y*y-(PADS[i].r/10)**2;
    const dot=x*dx+y*dy, disc=dot*dot-c*d2;
    if (c<=0 || dot<=0 || disc<=0) continue;
    t=Math.min(t, (dot-Math.sqrt(disc))/d2);
  }
  if (t===1) return to;
  // Leave a margin wider than position quantization on remote screens.
  t=Math.max(0,t-.002/Math.sqrt(d2));
  return { x:from.x+t*dx, y:from.y+t*dy, ms:Math.max(1,Math.round(to.ms*t)), circle:true };
}

// Enter the next platform on landing. Finishing keeps the medal until the
// player starts the sequence again or returns to the seat.
export function advanceCourse(next:number, landed:number) {
  if (next===PADS.length && landed===0) return 1;
  return next<PADS.length && next===landed ? next+1 : next;
}
