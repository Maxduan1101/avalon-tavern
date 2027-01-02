import * as T from "three";
import { describe, expect, it, vi } from "vitest";
import type { PublicRoomState, PrivatePlayerState } from "../../shared/game";
import { TABLE } from "../../shared/floorPlan";
import { Ballots } from "./ballots";
import { Dealer, dealLandingMs, shuffleMs } from "./dealer";
import { CARD_RADIUS, COLS, ROWS } from "./identityCard";

const dealer = new Dealer();
const turn = (phase: "mission" | "vote" | "missionResult") => ({
  phase, phaseId: phase, players: Array.from({ length: 5 }, (_, i) => ({ id: String(i) })),
  proposal: ["2", "0"], missionSubmitted: [],
} as unknown as PublicRoomState);
const priv = (id: string, evil = false) => ({
  playerId: id, canMission: true, canVote: true, canFailMission: evil,
} as PrivatePlayerState);
const round = {seats:[0,2]};

function setup() {
  const print = vi.fn((key: string) => {
    const t = new T.Texture();
    t.name = key;
    vi.spyOn(t, "dispose");
    return t;
  });
  const ballots = new Ballots(print);
  const cards = ballots.root.children;
  const paper = (i: number) => cards[i].children[0] as T.Mesh<T.PlaneGeometry,T.MeshBasicMaterial>;
  const faces = () => cards.filter(c => c.visible).map(c => {
    const ink = c.children[1]?.visible ? c.children[1] : c.children[0];
    return (ink as T.Mesh<T.PlaneGeometry,T.MeshBasicMaterial>).material.map!.name;
  });
  const click = (i: number) => {
    const eye = new T.Vector3(0,TABLE.top+.83,-3.66);
    const target = cards[i].position.clone();
    target.y += .16;
    return ballots.pick(new T.Raycaster(eye,target.sub(eye).normalize()));
  };
  return { ballots, cards, paper, faces, click, print };
}

describe("private mission pairs", () => {
  it("deals two backs to each participant, keeping the far half flat and locking the loyal player's failure", () => {
    const { ballots, paper, faces, click, print } = setup();
    const state = turn("mission");
    ballots.sync(state,priv("0"),"0",false);
    // The previous vote's lamps can hold the view before dealing starts.
    ballots.tick(0,dealer,round,false);
    const t = dealLandingMs(0,5,round,1);
    dealer.update(t,t,5,round);
    ballots.tick(t,dealer,round,true);
    expect(faces()).toEqual(["back","back"]);
    expect(click(0)).toBeUndefined();
    ballots.tick(3000,dealer,round,false);
    expect(faces()).toEqual(["back","back","back","back"]);
    ballots.sync(state,priv("0"),"0",false);
    ballots.tick(3500,dealer,round,false);
    expect(faces()).toEqual(["mission-success","locked","back","back"]);
    for (const i of [0,1]) {
      const p = paper(i).geometry.attributes.position;
      expect(p.getY(0)).toBeGreaterThan(.28);
      expect(p.getY(ROWS*(COLS+1))).toBe(0);
    }
    expect(click(0)).toBe("mission-success");
    for (const i of [1,4,5]) expect(click(i)).toBeUndefined();
    ballots.sync(state,priv("0",true),"0",true);
    ballots.tick(3600,dealer,round,false);
    expect(click(0)).toBe("mission-fail");
    expect(click(1)).toBe("mission-success");
    ballots.dispose();
    expect(print).toHaveBeenCalledTimes(4);
    for (const {value} of print.mock.results) expect(value.dispose).toHaveBeenCalledOnce();
  });

  it("renders no team ballots and never shows an old player's private faces", () => {
    const { ballots, faces, click, print } = setup();
    ballots.sync(turn("vote"),priv("0"),"0",false);
    ballots.tick(0,dealer,undefined,false);
    expect(ballots.root.visible).toBe(false);
    expect(print).not.toHaveBeenCalled();
    const state = turn("mission");
    ballots.sync(state,priv("0"),"0",true);
    ballots.tick(0,dealer,undefined,false);
    ballots.tick(500,dealer,undefined,false);
    expect(click(0)).toBeUndefined();
    expect(click(1)).toBe("mission-success");
    ballots.sync(state,priv("0"),"2",false);
    ballots.tick(1000,dealer,undefined,false);
    expect(faces()).toEqual(["back","back","back","back"]);
    expect(click(1)).toBeUndefined();
    ballots.dispose();
  });

  it.each([false,true])("seals the same single centred back before collection, last player = %s",last=>{
    const { ballots, cards, faces, click } = setup();
    const state = turn("mission");
    if (last) state.missionSubmitted = ["2"];
    ballots.sync(state,priv("0",true),"0",last);
    ballots.tick(0,dealer,round,false);
    ballots.tick(500,dealer,round,false);
    expect(click(Number(last))).toBe("mission-success");
    const submitted = last ? turn("missionResult") : {...state, missionSubmitted:["0"]};
    const closing = {...round,collect:last};
    const tick = (t:number) => {
      dealer.update(t,t-550,5,closing);
      ballots.tick(500+t,dealer,closing,last);
    };
    ballots.sync(submitted,{...priv("0",true),canMission:false},"0",false);
    expect(click(0)).toBeUndefined();
    tick(0);
    tick(240);
    expect(ballots.sealing).toBe(true);
    expect(faces().every(f=>f==="back")).toBe(true);
    expect(cards[1].visible).toBe(true);
    expect(cards[0].position.x).toBeGreaterThan(0);
    expect(cards[0].position.x).toBeLessThan(.305);
    expect(cards[0].position.x).toBeCloseTo(-cards[1].position.x);
    ballots.sync(submitted,priv("0"),"0",false);
    tick(510);
    expect(ballots.sealing).toBe(false);
    expect(faces().length).toBe(last ? 2 : 3);
    expect(cards[0].position.x).toBeCloseTo(0);
    expect(cards[0].position.z).toBeCloseTo(-CARD_RADIUS);
    expect(cards[1].visible).toBe(false);
    if (last) {
      tick(550+shuffleMs(5,closing));
      expect(faces()).toEqual([]);
    }
    ballots.dispose();
  });
});
