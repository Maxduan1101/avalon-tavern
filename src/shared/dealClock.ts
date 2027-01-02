// The dealer knows only the public seat numbers. The same face-down prop is
// returned for either choice, including unsuccessful missions.
export type DealRound = { seats:readonly number[]; collect?:boolean };
const visits=(count:number,round?:DealRound)=>round ? round.seats.length : count;
const lead=(round?:DealRound)=>round ? 60 : 1050;
const walk=(n:number,round?:DealRound)=>(round ? 2950 : 4370)/n;
const pause=(round?:DealRound)=>round ? 457 : 532;
const draw=(round?:DealRound)=>round ? 158 : 278;
const slide=(round?:DealRound)=>round ? 163 : 224;
const pairGap=165, returnTime=71;

// Compute all cues from one clock. Skipped seats take walking time but never
// incur an extra stop. The chosen team's selection order isn't significant.
function before(i:number,round?:DealRound) {
  if (!round) return i;
  let n=0;
  for(const seat of round.seats) if (seat<i) n++;
  return n;
}
function arrive(index:number,count:number,round?:DealRound) {
  return lead(round)+index*walk(count,round)+before(index,round)*pause(round);
}
function takes(index:number,round?:DealRound) {
  return !round || round.seats.includes(index);
}

export function dealReleaseMs(index:number,count:number,round?:DealRound,copy=0) {
  if(!takes(index,round)) return Infinity;
  if(round?.collect) return 150+before(index,round)*33;
  return arrive(index,count,round)+draw(round)+(round ? pairGap*copy : 0);
}
export function dealLandingMs(index:number,count:number,round?:DealRound,copy=0) {
  const release=dealReleaseMs(index,count,round,copy);
  return release+(round?.collect ? 751 : slide(round));
}
const shuffleStart = (n:number) => 1180 + 33*n;
const gatherEnd = (n:number) => shuffleStart(n) + 973;
export function shuffleMs(count:number,round:DealRound) {
  return shuffleStart(visits(count,round));
}
export function dealDuration(count:number,round?:DealRound) {
  if(!count || !visits(count,round)) return 0;
  if(round?.collect) return gatherEnd(visits(count,round));
  let last=count-1;
  while(last>=0&&!takes(last,round))last--;
  return dealLandingMs(last,count,round,round?1:0)+118;
}

// Additional cues used by the dealer's gait, hands and pack.
export const dealCues = { visits, lead, walk, pause, draw, slide, pairGap, returnTime, before, arrive, takes } as const;

// No vote cards. Hold the public lights before the host serves the team.
export const LIGHTS_MS = 2000;
export const SEAL_MS = 550;
export const SPREAD_MS = 490;
export const TURN_MS = 425;
export const TURN_GAP_MS = 570;
export function spreadAt(n:number) {
  return SEAL_MS + gatherEnd(n);
}
export function turnAt(n:number, i:number) {
  return spreadAt(n) + SPREAD_MS + i * TURN_GAP_MS;
}
export function revealedAt(n:number) {
  return turnAt(n,Math.max(0,n-1)) + TURN_MS;
}
export function missionResultDuration(n:number) {
  return Math.max(8000,revealedAt(n) + 2700);
}
