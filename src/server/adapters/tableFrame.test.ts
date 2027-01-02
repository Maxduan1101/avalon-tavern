import { describe, expect, it } from "vitest";
import { RoomManager } from "../roomManager";
import { restoreView, type TableView } from "../../shared/tableFrame";
import { buildFrame } from "./tableFrame";

function sample():TableView {
  const rooms=new RoomManager([]);
  try {
    const { roomCode, playerId }=rooms.createRoom("Cat",5,"moss");
    rooms.joinRoom(roomCode,"Kid","kid");
    return { room:rooms.getPublicState(roomCode), personal:rooms.getPrivateState(roomCode,playerId) };
  } finally { rooms.close(); }
}

describe("personalized room updates", () => {
  it("carries accumulated drinks on entry and scene changes, keeping them through a seat-only delta", () => {
    const prior = sample(), next = structuredClone(prior);
    const id = next.personal.playerId;
    next.room.scene = { cups: {}, revision: 4, effects: { [id]: { kinds: ["flame", "glow"], grade: 4 } } };
    expect(buildFrame(undefined, next)?.room.scene).toEqual(next.room.scene);
    const sip = buildFrame(prior, next)!;
    expect(sip).toHaveProperty("base");
    const active = restoreView(sip, prior.room, prior.personal)!;
    expect(active.room.scene).toEqual(next.room.scene);
    const ready = structuredClone(next);
    ready.room.players[1].ready = true;
    const seat = buildFrame(next, ready)!;
    expect(seat.room.scene).toBeUndefined();
    expect(restoreView(seat, active.room, active.personal)?.room.scene).toEqual(next.room.scene);
    expect(restoreView(buildFrame(ready, prior)!, ready.room, ready.personal)?.room.scene?.effects).toBeUndefined();
  });

  it("only sends changes to the affected seat, leaves the prior view intact and rejects revision gaps", () => {
    const prior=sample();
    const next=structuredClone(prior);
    next.room.players[1].ready=true;
    next.room.revision=(prior.room.revision ?? 0)+1;
    expect(buildFrame(undefined,prior)).toBe(prior);
    expect(buildFrame(prior,structuredClone(prior))).toBeNull();
    const frame=buildFrame(prior,next)!;
    expect(frame).toEqual({base:prior.room.revision,room:{revision:next.room.revision},seats:[[1,{ready:true}]]});
    expect(restoreView(frame,prior.room,prior.personal)).toEqual(next);
    expect(prior.room.players[1].ready).toBe(false);
    expect(restoreView(frame,next.room,next.personal)).toBeNull();
    expect(restoreView(frame,prior.room,null)).toBeNull();
  });

  it("appends history and replaces it exactly after withdrawal", () => {
    const prior=sample(), next=structuredClone(prior);
    next.room.history.push({type:"vote",team:["1","2"],quest:1,forced:true});
    const forward=buildFrame(prior,next)!;
    expect(forward).toHaveProperty("append",next.room.history);
    expect(restoreView(forward,prior.room,prior.personal)).toEqual(next);
    const back=buildFrame(next,prior)!;
    expect(back.room.history).toEqual([]);
    expect(restoreView(back,next.room,next.personal)).toEqual(prior);
  });

  it("replaces the entire view for a new player, new instance or deleted property", () => {
    const prior=sample(), next=structuredClone(prior);
    next.personal.playerId="other";
    expect(buildFrame(prior,next)).toBe(next);
    next.personal.playerId=prior.personal.playerId;
    next.room.instanceId="other";
    expect(buildFrame(prior,next)).toBe(next);
    next.room.instanceId=prior.room.instanceId;
    delete next.room.players[0].avatar;
    expect(buildFrame(prior,next)).toBe(next);
  });
});
