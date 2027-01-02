import { describe,it,expect,beforeEach,afterEach,vi } from "vitest";
import { mkdtempSync,rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { RoomManager } from "./roomManager";
import { RoomStore } from "./infrastructure/roomStore";
import { RoomPersistence } from "./infrastructure/roomPersistence";
import { snapshotRoom,parseRoomSnapshot } from "./infrastructure/roomSnapshot";
import { profile } from "../shared/tableProfile";
import { DAWN_MS } from "../shared/night";
const FIVE=300_000;
/** Drives the table's opening night (look, bow, called looks, dawn) up to the first team phase. */
function dawn(manager:RoomManager,code:string,players:{playerId:string;sessionToken:string}[]){
 for(let guard=0;guard<40&&manager.getRoom(code)!.phase==="reveal";guard++){
  const night=manager.getPublicState(code).night;
  if(!night)break;
  if(night.step==="peek"||night.step==="bow")for(const p of players)manager.nightAct(code,p.playerId,p.sessionToken,night.step);
  else if(night.step==="dawn")vi.advanceTimersByTime(DAWN_MS+1);
  else{
   for(const p of players){const mine=manager.getPrivateState(code,p.playerId).night;if(mine?.called&&!mine.raised)manager.nightAct(code,p.playerId,p.sessionToken,"rise");}
   for(const p of players)if(manager.getPrivateState(code,p.playerId).night?.raised)manager.nightAct(code,p.playerId,p.sessionToken,"lower");
  }
 }
 expect(manager.getRoom(code)!.phase).toBe("team");
}
describe("private lobby seat lease: five minutes offline only",()=>{
 let m:RoomManager;
 beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(1700000000000);m=new RoomManager([],undefined,{revealDurationMs:5,resultDurationMs:5,proposalResultDurationMs:5},{privateTable:true})});
 afterEach(()=>{m.close();vi.useRealTimers()});
 const room=(id:string)=>m.getRoom(id)!;
 const users=(count:number)=>Array.from({length:count},(_,i)=>m.createRoom("Seat"+i));
 it("keeps same session until the boundary, then releases only the expired seat",()=>{
  const [h,p]=users(2);m.disconnectPlayer(p.playerId);vi.advanceTimersByTime(FIVE-1);expect(room(h.roomCode).players).toHaveLength(2);
  vi.advanceTimersByTime(1);expect(room(h.roomCode).players.map(x=>x.id)).toEqual([h.playerId]);
  expect(()=>m.rejoinRoom(p.roomCode,p.playerId,p.sessionToken)).toThrow();
  const fresh=m.createRoom("Seat1");expect(fresh.playerId).not.toBe(p.playerId);
 });
 it("reconnect cancels the timer; repeated disconnect notification doesn't extend a new offline period",()=>{
  const [h,p]=users(2);m.disconnectPlayer(p.playerId);vi.advanceTimersByTime(FIVE-1);m.rejoinRoom(p.roomCode,p.playerId,p.sessionToken);
  vi.advanceTimersByTime(FIVE+1);expect(room(h.roomCode).players).toHaveLength(2);
  m.disconnectPlayer(p.playerId);vi.advanceTimersByTime(FIVE-1);m.disconnectPlayer(p.playerId);vi.advanceTimersByTime(1);
  expect(room(h.roomCode).players).toHaveLength(1);
 });
 it("late session cannot slip in through the gap before an overdue timer callback",()=>{
  const [h,p]=users(2);m.disconnectPlayer(p.playerId);vi.setSystemTime(Date.now()+FIVE);
  expect(()=>m.rejoinRoom(p.roomCode,p.playerId,p.sessionToken)).toThrow();expect(room(h.roomCode).players).toHaveLength(1);
 });
 it("host expiry transfers host to a connected player ahead of a still-offline next seat",()=>{
  const [h,p,q]=users(3);m.disconnectPlayer(h.playerId);vi.advanceTimersByTime(1000);m.disconnectPlayer(p.playerId);
  vi.advanceTimersByTime(FIVE-1000);expect(room(h.roomCode).hostId).toBe(q.playerId);expect(room(h.roomCode).players).toHaveLength(2);
  expect(room(h.roomCode).players.filter(x=>x.isHost).map(x=>x.id)).toEqual([q.playerId]);
  vi.advanceTimersByTime(1000);expect(room(h.roomCode).players).toHaveLength(1);
 });
 it("host expiry transfers to a remaining offline but unexpired seat if nobody is online",()=>{
  const [h,p]=users(2);m.disconnectPlayer(h.playerId);vi.advanceTimersByTime(1000);m.disconnectPlayer(p.playerId);
  vi.advanceTimersByTime(FIVE-1000);expect(room(h.roomCode).hostId).toBe(p.playerId);
  m.rejoinRoom(p.roomCode,p.playerId,p.sessionToken);vi.advanceTimersByTime(5000);expect(room(h.roomCode).players).toHaveLength(1);
 });
 it("vacant fixed table preserves custom rules and player count through actual SQLite persistence/restart",()=>{
  const d=mkdtempSync(join(tmpdir(),"avalon-seat-lease-"));const file=join(d,"room.sqlite");
  const store=new RoomStore(file);const persistence=new RoomPersistence(m,new Map(),store);m.setRoomChangeListener(c=>persistence.save(c));
  const [h,p]=users(2);m.setTargetPlayerCount(h.roomCode,h.playerId,h.sessionToken,7);
  const rule={...profile(7),kind:"custom" as const,seconds:20};m.configureTable(h.roomCode,h.playerId,h.sessionToken,rule);
  persistence.save(h.roomCode);m.disconnectPlayer(h.playerId);m.disconnectPlayer(p.playerId);persistence.save(h.roomCode);
  vi.advanceTimersByTime(FIVE);expect(room(h.roomCode).players).toEqual([]);expect(room(h.roomCode).hostId).toBe("");
  expect(parseRoomSnapshot(snapshotRoom(room(h.roomCode),null)).players).toEqual([]);
  persistence.close();m.close();
  m=new RoomManager([],undefined,{}, {privateTable:true});
  const nextStore=new RoomStore(file);const nextPersistence=new RoomPersistence(m,new Map(),nextStore);m.setRoomChangeListener(c=>nextPersistence.save(c));
  try {
   expect(room(h.roomCode).players).toHaveLength(0);expect(room(h.roomCode).recovery).toBeUndefined();
   expect(room(h.roomCode).targetPlayerCount).toBe(7);expect(room(h.roomCode).profiles?.["7"]).toEqual(rule);
   const fresh=m.createRoom("Seat0");expect(fresh.roomCode).toBe(h.roomCode);expect(fresh.playerId).not.toBe(h.playerId);
   expect(room(h.roomCode).hostId).toBe(fresh.playerId);expect(room(h.roomCode).tableRules).toEqual(rule);
   expect(()=>m.rejoinRoom(h.roomCode,h.playerId,h.sessionToken)).toThrow();
   m.dissolveRoom(fresh.roomCode,fresh.playerId,fresh.sessionToken);expect(m.roomCodes()).toEqual([]);
  }finally{nextPersistence.close();rmSync(d,{recursive:true,force:true})}
 });
 it("preserves an actual timestamp across restart; recovery protects until active players return",()=>{
  const [h,p]=users(2);m.disconnectPlayer(p.playerId);vi.advanceTimersByTime(120_000);
  const saved=parseRoomSnapshot(snapshotRoom(room(h.roomCode),null)),checkpoint=Date.now();m.close();
  m=new RoomManager([],undefined,{}, {privateTable:true});m.restoreRooms([saved],checkpoint);
  expect(room(h.roomCode).recovery).toBeDefined();m.rejoinRoom(h.roomCode,h.playerId,h.sessionToken);expect(room(h.roomCode).recovery).toBeUndefined();
  vi.advanceTimersByTime(180_000-1);expect(room(h.roomCode).players).toHaveLength(2);vi.advanceTimersByTime(1);expect(room(h.roomCode).players).toHaveLength(1);
 });
 it("expired seat is not removed during recovery; once recovery finishes the expired seat is released",()=>{
  const [h,p]=users(2);m.disconnectPlayer(p.playerId);vi.advanceTimersByTime(1000);
  const saved=parseRoomSnapshot(snapshotRoom(room(h.roomCode),null)),checkpoint=Date.now();m.close();vi.setSystemTime(checkpoint+FIVE);
  m=new RoomManager([],undefined,{}, {privateTable:true});m.restoreRooms([saved],checkpoint);
  expect(room(h.roomCode).players).toHaveLength(2);expect(room(h.roomCode).recovery).toBeDefined();
  vi.advanceTimersByTime(30_000);expect(room(h.roomCode).players).toHaveLength(2);
  m.rejoinRoom(h.roomCode,h.playerId,h.sessionToken);expect(room(h.roomCode).players).toHaveLength(1);
 });
 it("legacy individual offline times unknown receive five minutes; continuous whole-table idle time can prove expiry",()=>{
  const [h,p]=users(2);m.disconnectPlayer(p.playerId);
  let saved=snapshotRoom(room(h.roomCode),null);for(const x of saved.players)delete x.lobbyOfflineSince;
  m.close();vi.setSystemTime(Date.now()+FIVE+1000);
  m=new RoomManager([],undefined,{}, {privateTable:true});m.restoreRooms([saved],Date.now()-FIVE);
  m.rejoinRoom(h.roomCode,h.playerId,h.sessionToken);
  vi.advanceTimersByTime(FIVE-1);expect(room(h.roomCode).players).toHaveLength(2);vi.advanceTimersByTime(1);expect(room(h.roomCode).players).toHaveLength(1);
  m.disconnectPlayer(h.playerId);saved=snapshotRoom(room(h.roomCode),null);delete saved.players[0].lobbyOfflineSince;
  m.close();const checkpoint=Date.now();vi.setSystemTime(checkpoint+FIVE);
  m=new RoomManager([],undefined,{}, {privateTable:true});m.restoreRooms([saved],checkpoint);
  expect(room(h.roomCode).players).toHaveLength(1);vi.advanceTimersByTime(59_999);expect(room(h.roomCode).players).toHaveLength(1);vi.advanceTimersByTime(1);expect(room(h.roomCode).players).toHaveLength(0);
 });
 it("does not drop seats/identities/votes during play or result; a fresh five minutes starts on return to lobby",()=>{
  const players=users(5);const h=players[0];players.slice(1).forEach(p=>m.setPlayerReady(p.roomCode,p.playerId,p.sessionToken,true));
  m.startRoom(h.roomCode,h.playerId,h.sessionToken);dawn(m,h.roomCode,players);const r=room(h.roomCode),lead=r.players[r.leaderIndex];m.proposeTeam(h.roomCode,lead.id,lead.sessionToken,r.players.slice(0,2).map(p=>p.id));
  const p=players.slice(1).find(u => m.getPrivateState(h.roomCode, u.playerId).role !== "assassin")!,role=r.players.find(x=>x.id===p.playerId)!.role;
  m.submitVote(p.roomCode,p.playerId,p.sessionToken,false);m.disconnectPlayer(p.playerId);vi.advanceTimersByTime(FIVE*3);
  expect(r.players).toHaveLength(5);expect(r.votes.get(p.playerId)).toBe(false);expect(r.players.find(x=>x.id===p.playerId)!.role).toBe(role);
  // Reaching a settled match is independent of a player's absence; finish through the normal veto path.
  for(let i=0;i<5;i++){
   for(const u of players){if(!r.votes.has(u.playerId)) m.submitVote(u.roomCode,u.playerId,u.sessionToken,false)}
   vi.advanceTimersByTime(10);
   if(r.phase==="assassin")break;
   const leader=r.players[r.leaderIndex];m.proposeTeam(h.roomCode,leader.id,leader.sessionToken,r.players.slice(0,2).map(x=>x.id));
  }
  expect(r.phase).toBe("assassin");
  vi.advanceTimersByTime(FIVE*3);
  expect(r.players).toHaveLength(5);
  const assassin=r.players.find(x=>x.role==="assassin")!;
  const target=r.players.find(x=>x.role==="servant")!;
  m.chooseAssassinTarget(h.roomCode,assassin.id,assassin.sessionToken,target.id);
  expect(r.phase).toBe("result");vi.advanceTimersByTime(FIVE*3);expect(r.players).toHaveLength(5);
  m.restartRoom(h.roomCode,h.playerId,h.sessionToken);vi.advanceTimersByTime(FIVE-1);expect(r.players).toHaveLength(5);vi.advanceTimersByTime(1);expect(r.players).toHaveLength(4);
 });
 it("manual leave and dissolution preserve their existing immediate semantics",()=>{
  const [h,p]=users(2);m.disconnectPlayer(p.playerId);m.leaveRoom(p.roomCode,p.playerId,p.sessionToken);expect(room(h.roomCode).players).toHaveLength(1);
  m.leaveRoom(h.roomCode,h.playerId,h.sessionToken);expect(m.roomCodes()).toEqual([]);vi.advanceTimersByTime(FIVE);
  const fresh=m.createRoom("Seat0");expect(fresh.roomCode).toBe(h.roomCode);expect(room(h.roomCode).hostId).toBe(fresh.playerId);
 });
});
