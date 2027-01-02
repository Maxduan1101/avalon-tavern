import { describe, expect, it } from "vitest";
import * as T from "three";
import { BAR, TABLE, seatSpot } from "../../shared/floorPlan";
import { CARD_RADIUS } from "./identityCard";
import { Dealer, dealerSpot, dealDuration, dealLandingMs, dealReleaseMs, shuffleMs, type DealRound } from "./dealer";

describe("masked tavern keeper",()=>{
  const dealer=new Dealer();
  const card=new T.Group();
  const rest=new T.Vector3();

  function sample(t:number,i:number,n:number,round?:DealRound,copy=0) {
    const target=seatSpot(i,n,round?2.73:CARD_RADIUS);
    rest.set(target.x,TABLE.top+.012,target.z);
    card.position.copy(rest);
    card.rotation.set(0,Math.PI-target.angle,0);
    card.visible=true;
    dealer.update(7846+t,t,n,round);
    return dealer.dealCard(i,card,rest,copy);
  }

  it("stands on the guest side of the bar and returns to the table on reconnect",()=>{
    dealer.update(0,Infinity,0);
    expect(dealer.root.position.z).toBeGreaterThan(BAR.front);
    dealer.update(542,Infinity,8,undefined,true);
    expect(dealer.root.position.x).toBeCloseTo(dealerSpot(8).x);
    dealer.root.updateMatrixWorld();
    dealer.root.traverse(node=>expect(node.matrixWorld.elements.every(Number.isFinite)).toBe(true));
  });

  it.each([5,6,7,8,9,10])("walks around the backs of %i chairs, stopping alongside each player",n=>{
    const point=dealer.root.position;
    const seats=Array.from({length:n},(_,i)=>seatSpot(i,n));
    dealer.update(0,0,n);
    const from=point.clone();
    for(let ms=0;ms<dealDuration(n)+1200;ms+=10) {
      dealer.update(ms,ms,n);
      expect(point.y).toBe(0);
      expect(point.distanceTo(from)).toBeLessThan(.23);
      from.copy(point);
      const nearest=Math.min(...seats.map(s=>Math.hypot(s.x-point.x,s.z-point.z)));
      expect(nearest).toBeGreaterThan(1.26);
    }
    let previous=0;
    for(let i=0;i<n;i++){
      const launch=dealReleaseMs(i,n),end=dealLandingMs(i,n),spot=dealerSpot(n,i);
      expect(launch).toBeGreaterThan(previous);
      expect(sample(0,i,n)).toBe(true);
      expect(card.visible).toBe(false);
      sample(launch,i,n);
      expect(card.visible).toBe(true);
      expect(point.x).toBeCloseTo(spot.x);
      expect(point.z).toBeCloseTo(spot.z);
      const release=card.position.clone();
      sample(launch-.00001,i,n);
      expect(release.distanceTo(card.position)).toBeLessThan(.000001);
      for(let t=launch;t<end;t+=22){
        expect(sample(t,i,n)).toBe(true);
        expect(card.position.y).toBeGreaterThan(TABLE.top);
        expect(card.position.y).toBeLessThan(TABLE.top+.022);
      }
      sample(end-1,i,n);
      expect(card.position.distanceTo(rest)).toBeLessThan(.001);
      expect(sample(end,i,n)).toBe(false);
      previous=end;
    }
    expect(previous).toBeLessThan(dealDuration(n));
  });

  it("gives two distinct cards to each mission member in table order, skipping the other guests",()=>{
    const round={seats:[5,1,6]};
    let previous=0;
    for(const i of [1,5,6]){
      for(const copy of [0,1]){
        const release=dealReleaseMs(i,8,round,copy);
        expect(release).toBeGreaterThan(previous);
        sample(release,i,8,round,copy);
        expect(card.visible).toBe(true);
        expect(card.position.y).toBeCloseTo(TABLE.top+.018);
        expect(dealer.root.position.x).toBeCloseTo(dealerSpot(8,i).x);
        expect(sample(release,2,8,round)).toBe(false);
        previous=dealLandingMs(i,8,round,copy);
        expect(sample(previous,i,8,round,copy)).toBe(false);
      }
    }
    expect(dealDuration(8,round)).toBeGreaterThan(previous);
    expect(dealDuration(8,round)).toBeLessThan(dealDuration(8,{seats:[0,1,2,3,4,5,6,7]}));
  });

  it("collects closed ballots around the candle and cuts the pack after the last return",()=>{
    const round={seats:[0,2,3,4],collect:true};
    const shuffle=shuffleMs(5,round);
    for(const i of round.seats){
      const finish=dealLandingMs(i,5,round);
      expect(shuffle).toBeGreaterThan(finish);
      for(let t=dealReleaseMs(i,5,round);t<finish;t+=16){
        expect(sample(t,i,5,round)).toBe(true);
        expect(Math.hypot(card.position.x,card.position.z)).toBeGreaterThan(2.66);
        expect(card.position.y).toBeGreaterThan(TABLE.top);
      }
      sample(shuffle,i,5,round);
      expect(card.visible).toBe(false);
    }
    expect(dealDuration(5,round)).toBeGreaterThan(shuffle+850);
  });
});
