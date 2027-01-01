import {afterEach,beforeEach,describe,it,expect,vi} from "vitest";
import {RoomManager} from "./roomManager";import {snapshotRoom,parseRoomSnapshot} from "./infrastructure/roomSnapshot";
import {profile,profileSchema,sideCounts,type TableProfile} from "../shared/tableProfile";
describe("私人单桌（原 RoomManager 与 SQLite 快照接口）",()=>{
 let m:RoomManager;beforeEach(()=>{vi.useFakeTimers();m=new RoomManager([],undefined,{revealDurationMs:5,resultDurationMs:5,proposalResultDurationMs:5},{privateTable:true})});afterEach(()=>{m.close();vi.useRealTimers()});
 function setup(r:TableProfile){const ids=Array.from({length:r.n},(_,i)=>m.createRoom("Seat"+i));const c=ids[0].roomCode;expect(m.roomCodes()).toEqual([c]);const h=ids[0];m.configureTable(c,h.playerId,h.sessionToken,r);ids.slice(1).forEach(u=>m.setPlayerReady(c,u.playerId,u.sessionToken,true));m.startRoom(c,h.playerId,h.sessionToken);vi.advanceTimersByTime(6);const room=m.getRoom(c)!;const one=(id:string)=>ids.find(u=>u.playerId===id)!;const leader=()=>one(m.getPublicState(c).leaderId!);const propose=(q=room.questIndex,team=room.players.slice(0,r.sizes[q]).map(p=>p.id))=>{const h=leader();m.proposeTeam(c,h.playerId,h.sessionToken,team,q);return team};
 const vote=(fn:(id:string)=>boolean=()=>true)=>ids.filter(u=>!room.votes.has(u.playerId)).forEach(u=>{m.submitVote(c,u.playerId,u.sessionToken,fn(u.playerId))});
 const mission=(t:string[],bad:string[]=[])=>t.forEach(i=>{const u=one(i);m.submitMission(c,i,u.sessionToken,bad.includes(i))});return {ids,c,h,room,one,leader,propose,vote,mission}}
 for(let n=5;n<=10;n++)for(const k of ["classic","original"] as const)it(`${n}人 · ${k} 完整对局和再来一局`,()=>{const r=profile(n,k);const {c,h,ids,room,propose,vote,mission}=setup(r);expect(sideCounts(r).good+sideCounts(r).evil).toBe(n);expect(()=>m.configureTable(c,h.playerId,h.sessionToken,r)).toThrow();for(let j=0;j<3;j++){const t=propose();vote();mission(t);vi.advanceTimersByTime(6)}expect(room.phase).toBe("assassin");const a=room.players.find(p=>p.role==="assassin")!,target=room.players.find(p=>p.role==="merlin")!;m.chooseAssassinTarget(c,a.id,a.sessionToken,target.id);expect(room.winner).toBe("evil");m.restartRoom(c,h.playerId,h.sessionToken);expect(room.players.length).toBe(ids.length);expect(room.phase).toBe("lobby")});
 it("经典人数表", () => {
   expect(profile(5).sizes).toEqual([2, 3, 2, 3, 3]);
   expect(sideCounts(profile(9))).toEqual({ good: 6, evil: 3 });
 });

 function winForEvil(kind: "missionFailure" | "vetoLoss", rules = profile(5)) {
   const game = setup(rules);
   const { room, leader, propose, vote, mission } = game;
   const minion = room.players.find(p => p.role === "minion")!;
   const order = [minion.id, ...room.players.filter(p => p !== minion).map(p => p.id)];
   const rounds = kind === "missionFailure" ? 3 : rules.attempts;
   for (let i = 0; i < rounds; i++) {
     const previous = leader();
     const team = propose(room.questIndex, order.slice(0, rules.sizes[room.questIndex]));
     vote(() => kind === "missionFailure");
     if (kind === "missionFailure") mission(team, [minion.id]);
     if (i < rounds - 1) {
       vi.advanceTimersByTime(6);
       expect(leader().playerId).not.toBe(previous.playerId);
     }
   }
   return { ...game, minion };
 }

 describe.each(["missionFailure", "vetoLoss"] as const)("反方锁定胜局 · %s", kind => {
   it.each(["merlin", "servant"] as const)("仅刺客能在结果展示后出刀，选中 %s 保留原胜因", role => {
     const { c, h, ids, room, minion } = winForEvil(kind);
     const assassin = room.players.find(p => p.role === "assassin")!;
     const target = room.players.find(p => p.role === role)!;
     const strike = () => m.chooseAssassinTarget(c, assassin.id, assassin.sessionToken, target.id);
     expect(room.phase).toBe(kind === "missionFailure" ? "missionResult" : "proposalResult");
     expect(m.getPublicState(c).revealedRoles).toEqual([]);
     expect(m.getPrivateState(c, assassin.id).canAssassinate).toBe(false);
     expect(strike).toThrow();
     vi.advanceTimersByTime(6);
     const stage = m.getPublicState(c);
     expect(stage.phase).toBe("assassin");
     expect(stage.revealedRoles.map(p => p.role).sort()).toEqual(["assassin", "minion"]);
     for (const p of room.players) expect(m.getPrivateState(c, p.id).canAssassinate).toBe(p === assassin);
     expect(() => m.chooseAssassinTarget(c, minion.id, minion.sessionToken, target.id)).toThrow();
     expect(() => m.chooseAssassinTarget(c, assassin.id, assassin.sessionToken, minion.id)).toThrow();

     if (role === "servant") {
       const saved = parseRoomSnapshot(snapshotRoom(room, null));
       m.close();
       m = new RoomManager([], undefined, {}, { privateTable: true });
       m.restoreRooms([saved], Date.now());
       for (const u of ids) m.rejoinRoom(c, u.playerId, u.sessionToken);
       expect(m.getPrivateState(c, assassin.id).canAssassinate).toBe(true);
     }
     strike();
     expect(m.getPublicState(c)).toMatchObject({
       phase: "result", winner: "evil", winnerDetails: { kind, targetPlayerId: target.id },
     });
     expect(strike).toThrow();
     m.restartRoom(c, h.playerId, h.sessionToken);
     expect(m.getPublicState(c)).toMatchObject({ phase: "lobby", winner: null, revealedRoles: [], rejectCount: 0, score: { fail: 0 } });
     expect(m.getPublicState(c).winnerDetails).toBeUndefined();
   });

   it("无刺客时直接结算", () => {
     const { c } = winForEvil(kind, { ...profile(5), kind: "custom", roles: ["minion", "minion", "servant", "servant", "servant"] });
     vi.advanceTimersByTime(6);
     expect(m.getPublicState(c)).toMatchObject({ phase: "result", winner: "evil", winnerDetails: { kind } });
   });
 });
 it("私有视野、断线与时间不代投；服务器原快照保存已提交选择",()=>{const {c,h,ids,room,propose,vote,mission}=setup(profile(5));const t=propose();const p=ids[1];m.submitVote(c,p.playerId,p.sessionToken,false);m.disconnectPlayer(p.playerId);vi.advanceTimersByTime(3600000);expect(room.votes.size).toBe(1);expect(room.votes.get(p.playerId)).toBe(false);const saved=parseRoomSnapshot(snapshotRoom(room,null));const other=new RoomManager([],undefined,{}, {privateTable:true});try{other.restoreRooms([saved],Date.now());for(const u of ids)other.rejoinRoom(c,u.playerId,u.sessionToken);expect(other.getRoom(c)?.votes.get(p.playerId)).toBe(false);expect(other.getPrivateState(c,p.playerId).role).toBe(m.getPrivateState(c,p.playerId).role)}finally{other.close()}
 m.rejoinRoom(c,p.playerId,p.sessionToken);vote();const u=ids.find(a=>t.includes(a.playerId))!;m.submitMission(c,u.playerId,u.sessionToken,false);m.disconnectPlayer(u.playerId);vi.advanceTimersByTime(3600000);expect(room.missionVotes.size).toBe(1);const pub=m.getPublicState(c);expect(pub.revealedRoles).toEqual([]);expect(pub.players[0]).not.toHaveProperty("role");expect(pub).not.toHaveProperty("missionVotes");expect(m.getPrivateState(c,h.playerId)).not.toHaveProperty("roles");const non=ids.find(i=>!t.includes(i.playerId))!;expect(()=>m.submitMission(c,non.playerId,non.sessionToken,false)).toThrow();expect(()=>m.submitMission(c,u.playerId,u.sessionToken,false)).toThrow();mission(t.filter(id=>id!==u.playerId));});
 it.each(["team", "vote", "mission"] as const)("刺客可以在 %s 阶段直接结算，其他人无权刺杀", phase => {
   const { c, room, propose, vote } = setup({ ...profile(5), kind: "custom", seconds: 10 });
   if (phase !== "team") propose();
   if (phase === "mission") vote();
   expect(room.phase).toBe(phase);
   const assassin = room.players.find(p => p.role === "assassin")!;
   const merlin = room.players.find(p => p.role === "merlin")!;
   const servant = room.players.find(p => p.role === "servant")!;
   expect(m.getPublicState(c).revealedRoles).toEqual([]);
   expect(() => m.chooseAssassinTarget(c, servant.id, servant.sessionToken, merlin.id)).toThrow();
   expect(() => m.chooseAssassinTarget(c, assassin.id, assassin.sessionToken, assassin.id)).toThrow();
   const hit = phase !== "vote";
   const target = hit ? merlin : servant;
   m.chooseAssassinTarget(c, assassin.id, assassin.sessionToken, target.id);
   const result = m.getPublicState(c);
   expect(result).toMatchObject({
     phase: "result", timer: null, winner: hit ? "evil" : "good",
     winnerDetails: { kind: hit ? "assassinHit" : "assassinMiss", targetPlayerId: target.id },
   });
   expect(() => m.chooseAssassinTarget(c, assassin.id, assassin.sessionToken, hit ? servant.id : merlin.id)).toThrow();
   vi.advanceTimersByTime(11_000);
   expect(m.getPublicState(c).phaseId).toBe(result.phaseId);
 });

 it("队长投票后仍可撤销未结算车队，保存时清空原选票并重置提醒", () => {
   const { c, room, leader, propose, vote } = setup({ ...profile(5), kind: "custom", seconds: 10 });
   const { playerId, sessionToken } = leader();
   const withdraw = () => m.withdrawTeam(c, playerId, sessionToken);
   propose();
   m.submitVote(c, playerId, sessionToken, true);
   expect(m.getPrivateState(c, playerId)).toMatchObject({ canVote: false, canWithdraw: true });
   vi.advanceTimersByTime(5_000);
   withdraw();
   expect(m.getPublicState(c)).toMatchObject({
     phase: "team", leaderId: playerId, voteSubmitted: [], proposal: [], rejectCount: 0, history: [],
     timer: { kind: "team", deadline: Date.now() + 10_000 },
   });
   expect(parseRoomSnapshot(snapshotRoom(room, null))).toMatchObject({ phase: "team", votes: [], proposal: [] });
   expect(m.getPrivateState(c, playerId)).toMatchObject({ canPropose: true, canWithdraw: false });
   expect(withdraw).toThrow("无法撤销");
   propose();
   expect(m.getPrivateState(c, playerId).canVote).toBe(true);
   vote();
   expect(room.phase).toBe("mission");
   expect(m.getPrivateState(c, playerId).canWithdraw).toBe(false);
   expect(withdraw).toThrow("无法撤销");
   expect(room.history).toHaveLength(1);
 });

 it("末次强制出队只在首张任务牌提交前可撤销，保留前次否决记录", () => {
   const { c, room, leader, propose, vote, mission } = setup({ ...profile(5, "original"), kind: "custom", attempts: 2 });
   propose();
   vote(() => false);
   expect(() => m.withdrawTeam(c, leader().playerId, leader().sessionToken)).toThrow("无法撤销");
   vi.advanceTimersByTime(6);
   const { playerId, sessionToken } = leader();
   const withdraw = () => m.withdrawTeam(c, playerId, sessionToken);
   const before = m.getPublicState(c);
   propose(3);
   expect(room.phase).toBe("mission");
   expect(m.getPrivateState(c, playerId).canWithdraw).toBe(true);
   withdraw();
   expect(m.getPublicState(c)).toMatchObject({
     phase: "team", leaderId: playerId, questIndex: 3, proposal: [], rejectCount: 1, history: before.history, timer: null,
   });
   const team = propose();
   expect(room.history.at(-1)).toMatchObject({ type: "vote", forced: true, team, quest: 4 });
   mission(team.slice(0, 1));
   expect(m.getPrivateState(c, playerId).canWithdraw).toBe(false);
   expect(withdraw).toThrow("无法撤销");
   mission(team.slice(1));
   expect(room.history).toHaveLength(3);
   expect(room.score.success).toBe(1);
 });

 it("平票以及确认 1 秒提示不代投",()=>{const r=profile(6);r.kind="custom";r.seconds=1;const t=setup(r);t.propose();vi.advanceTimersByTime(3000);expect(t.room.votes.size).toBe(0);t.vote(id=>t.ids.slice(0,3).some(x=>x.playerId===id));expect(t.room.phase).toBe("proposalResult")});
 it("原版强制出队/任选任务，双失败门槛",()=>{const t=setup(profile(7,"original"));for(let j=0;j<6;j++){t.propose(3);t.vote(()=>false);vi.advanceTimersByTime(6)}const bad=t.room.players.find(p=>p.role==="assassin")!.id;const team=[bad,...t.room.players.filter(p=>p.id!==bad).map(p=>p.id)].slice(0,4);t.propose(3,team);expect(t.room.phase).toBe("mission");t.mission(team,[bad]);expect(t.room.score.success).toBe(1)});
 it("拒绝错牌、非主持设置、入桌中开第二张桌和私桌 AI",()=>{const r=profile(5);expect(profileSchema.safeParse({...r,roles:r.roles.slice(1)}).success).toBe(false);const {c,ids,h}=setup(r);expect(()=>m.configureTable(c,ids[1].playerId,ids[1].sessionToken,r)).toThrow();expect(()=>m.createRoom("X")).toThrow();expect(m.roomCodes()).toEqual([c]);expect(()=>m.addAIPlayers(c,h.playerId,h.sessionToken,1)).toThrow()});
});
