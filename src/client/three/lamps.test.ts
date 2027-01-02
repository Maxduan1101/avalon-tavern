import * as T from "three";
import { describe, expect, it } from "vitest";
import { seatSpot, TABLE } from "../../shared/floorPlan";
import type { PrivatePlayerState, PublicRoomState } from "../../shared/game";
import { profile } from "../../shared/tableProfile";
import { disposeAssets } from "./batch";
import { lampSignals, VoteLamps } from "./lamps";

function vote(n = 5) {
  const players = Array.from({length:n}, (_,i) => ({id:String(i)}));
  return {
    phase:"vote", players, leaderId:"0", questIndex:1, tableRules:profile(n), voteSubmitted:[],
    history:[{type:"vote",quest:2,team:[],voteDetails:players.map(({id},i) => ({playerId:id,approved:i%2===0})).reverse()}],
  } as unknown as PublicRoomState;
}

const privateVote = (playerId: string) => ({ playerId, canVote:true } as PrivatePlayerState);
const make = () => new VoteLamps(name => Object.assign(new T.Texture(), {name}));

function ray(i: number, n: number, dx: number) {
  const {x,z,angle} = seatSpot(i,n,2.81);
  const eye = seatSpot(i,n,TABLE.seat+.215);
  const start = new T.Vector3(eye.x,2.29,eye.z);
  const point = new T.Vector3(x-dx*Math.cos(angle), TABLE.top+.138, z-dx*Math.sin(angle));
  return new T.Raycaster(start,point.sub(start).normalize());
}

describe("voting lamps", () => {
  it("uses neutral lights until a complete public vote is revealed, regardless of submission order", () => {
    const state = vote();
    state.voteSubmitted = ["4","1"];
    expect(lampSignals(state)).toEqual(["dark","sealed","dark","dark","sealed"]);
    for (const phase of ["mission","proposalResult"] as const) {
      state.phase = phase;
      expect(lampSignals(state)).toEqual(["yes","no","yes","no","yes"]);
    }
    state.history[0].voteDetails!.pop();
    expect(lampSignals(state)).toEqual(Array(5).fill("sealed"));
    state.history[0].forced = true;
    expect(lampSignals(state)).toEqual([]);
  });

  it("never carries individual signals into secret ballots or a different quest", () => {
    const state = vote();
    state.phase = "mission";
    state.house = ["secretBallot"];
    expect(lampSignals(state)).toEqual(Array(5).fill("sealed"));
    state.house = [];
    state.history[0].voteDetails = undefined;
    expect(lampSignals(state)).toEqual(Array(5).fill("sealed"));
    state.questIndex++;
    expect(lampSignals(state)).toEqual([]);
  });

  it("places a reachable pair of keys at each possible chair and leaves a gap between them", () => {
    const lamps = make();
    for (let n=5; n<=10; n++) {
      const state = vote(n);
      for (let i=0; i<n; i++) {
        lamps.sync(state,privateVote(String(i)),String(i));
        lamps.tick(1024);
        expect(lamps.pick(ray(i,n,-.325))).toBe("vote-yes");
        expect(lamps.pick(ray(i,n,.325))).toBe("vote-no");
        expect(lamps.pick(ray(i,n,0))).toBeUndefined();
        expect(lamps.pick(ray((i+1)%n,n,.325))).toBeUndefined();
      }
    }
    disposeAssets(lamps.root);
  });

  it("drops stale input on submission, auto-vote, account change, recovery or room exit", () => {
    const lamps = make(), state = vote();
    const click = () => lamps.pick(ray(0,5,-.325));
    lamps.sync(state,privateVote("0"),"0");
    lamps.root.visible = false;
    expect(click()).toBeUndefined();
    lamps.tick(240);
    expect(click()).toBe("vote-yes");
    lamps.sync(state,privateVote("4"),"0");
    expect(click()).toBeUndefined();
    state.tableRules!.leaderYes = true;
    lamps.sync(state,privateVote("0"),"0");
    expect(click()).toBeUndefined();
    state.tableRules!.leaderYes = false;
    state.voteSubmitted = ["0"];
    lamps.sync(state,privateVote("0"),"0");
    expect(click()).toBeUndefined();
    state.voteSubmitted = [];
    state.recovery = {deadline:1234,connected:1,expected:5};
    lamps.sync(state,privateVote("0"),"0");
    lamps.tick(250);
    expect(lamps.root.visible).toBe(false);
    lamps.sync(undefined,undefined,"");
    lamps.tick(260);
    expect(lamps.root.visible).toBe(false);
    disposeAssets(lamps.root);
  });
});
