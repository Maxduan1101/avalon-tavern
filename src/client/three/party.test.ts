import * as T from "three";
import { describe, expect, it, vi } from "vitest";
import { TABLE, seatSpot } from "../../shared/floorPlan";
import { profile } from "../../shared/tableProfile";
import type { PublicRoomState } from "../../shared/game";
import { boardLayout } from "./board";
import { PartyPieces, partyLayout } from "./party";
import { disposeAssets } from "./batch";

function room(n:number):PublicRoomState {
  return {
    players:Array.from({length:n},(_,position)=>({
      id:String(position),name:String(position),position,connected:true,ready:true,isHost:!position,
    })),
    phase:"team",phaseId:"team-1",leaderId:"0",history:[],targetPlayerCount:n,questIndex:0,teamSize:2,tableRules:profile(n),
    roomCode:"12345678",hostId:"0",localUrls:[],requiredFails:1,rejectCount:0,proposal:[],
    voteSubmitted:[],missionSubmitted:[],score:{success:0,fail:0},winner:null,winnerReason:"",
    revealedRoles:[],servantCounts:null,speechOrder:[],timer:null,
  };
}

const material = () => new T.Texture();

describe("party miniatures",()=>{
  it("shows the same ordered rack and mission at every seat but only lets the captain pick",()=>{
    const state=room(7);
    const draft=["5","2","0"];
    const leader=partyLayout(state,"0",draft,3);
    expect(leader.slots).toHaveLength(4);
    for (const [i,id] of draft.entries()) {
      const p=leader.pieces.find(p=>p.id===id)!;
      expect(p.target.x).toBe(leader.slots[i].x);
      expect(p.target.z).toBe(leader.slots[i].z);
    }
    for (const {id} of state.players.slice(1)) {
      const other=partyLayout(state,id,draft,3);
      expect(other.slots).toHaveLength(4);
      expect(other.pieces.every(p=>!p.selectable)).toBe(true);
      for (const [i,player] of draft.entries()) {
        const piece=other.pieces.find(p=>p.id===player)!;
        expect(piece.target.x).toBe(other.slots[i].x);
        expect(piece.target.z).toBe(other.slots[i].z);
      }
    }
    const pieces=new PartyPieces(material);
    pieces.sync(state,"1",draft,3);
    const ray=new T.Raycaster(new T.Vector3(0,4,-2.48),new T.Vector3(0,-1,0));
    expect(pieces.pick(ray)).toBeUndefined();
    state.phase="vote";
    pieces.sync(state,"0",draft);
    expect(pieces.root.visible).toBe(false);
    disposeAssets(pieces.root);
  });

  it("picks each figure from the captain's chair and above, clear of the mission seals",()=>{
    const pieces=new PartyPieces(material), ray=new T.Raycaster();
    let now=0;
    for (let n=5;n<=10;n++) {
      const state=room(n);
      for (let i=0;i<n;i++) {
        const me=state.leaderId=String(i);
        const spot=seatSpot(i,n,TABLE.seat+.215);
        const high=new T.Vector3(0,11,0), eye=new T.Vector3(spot.x,2.29+.04*Math.max(0,n-6),spot.z);
        for (const draft of [[],["1","3"]]) {
          pieces.sync(state,me,draft);
          pieces.tick(now+=1000);
          const layout=partyLayout(state,me,draft);
          const point=(p:T.Vector3)=>p.applyAxisAngle(new T.Vector3(0,1,0),layout.yaw);
          for (const p of layout.pieces) {
            const target=point(p.target.clone().add(new T.Vector3(0,TABLE.top+.27,0)));
            for (const at of [eye,high]) {
              ray.set(at,target.clone().sub(at).normalize());
              expect(pieces.pick(ray),[n,i,p.id,draft.length].join("/")).toBe(p.selectable?p.id:undefined);
            }
          }
          for (const p of boardLayout(state,me,[]).pieces.slice(0,5)) {
            const target=point(new T.Vector3(p.x,TABLE.top+.08,p.z));
            ray.set(eye,target.sub(eye).normalize());
            expect(pieces.pick(ray),[n,i,p.x].join("/")).toBeUndefined();
          }
        }
      }
    }
    disposeAssets(pieces.root);
  });

  it("hops between seats and recessed sockets without restarting on a routine redraw",()=>{
    const make=vi.fn(material), pieces=new PartyPieces(make);
    const state=room(10);
    state.tableRules!.sizes[0]=10;
    const [sockets,bases] = pieces.root.children as T.InstancedMesh[];
    const get=()=>{
      const matrix=new T.Matrix4();
      bases.getMatrixAt(4,matrix);
      return new T.Vector3().setFromMatrixPosition(matrix);
    };
    pieces.sync(state,"0",[]);
    expect(sockets.count).toBe(10);
    pieces.tick(0);
    const home=get();
    pieces.sync(state,"0",["4"]);
    expect(get()).toEqual(home);
    pieces.tick(180);
    expect(get().y).toBeGreaterThan(.3);
    for (let k=200;k<760;k+=25) {
      pieces.sync(state,"0",["4"]);
      pieces.tick(k);
    }
    const target=partyLayout(state,"0",["4"]).slots[0];
    expect(get().x).toBeCloseTo(target.x);
    expect(get().z).toBeCloseTo(target.z);
    pieces.sync(state,"0",[]);
    pieces.tick(1500);
    expect(get()).toEqual(home);
    expect(make).toHaveBeenCalledTimes(1);
    const dispose=vi.spyOn(make.mock.results[0].value,"dispose");
    state.players[3].avatar="penguin";
    pieces.sync(state,"0",[]);
    expect(dispose).toHaveBeenCalledTimes(1);
    pieces.sync(undefined,"0",[]);
    expect(pieces.root.visible).toBe(false);
    disposeAssets(pieces.root);
  });
});
