import {afterEach,beforeEach,describe,it,expect,vi} from "vitest";
import {RoomManager} from "./roomManager";import {snapshotRoom,parseRoomSnapshot} from "./infrastructure/roomSnapshot";
import {profile,profileSchema,sideCounts,type TableProfile} from "../shared/tableProfile";
import {DAWN_MS} from "../shared/night";
describe("私人单桌（原 RoomManager 与 SQLite 快照接口）",()=>{
 let m:RoomManager;beforeEach(()=>{vi.useFakeTimers();m=new RoomManager([],undefined,{revealDurationMs:5,resultDurationMs:5,proposalResultDurationMs:5},{privateTable:true})});afterEach(()=>{m.close();vi.useRealTimers()});
 // The opening night is a live ritual: look, bow, then every called role raises for its look.
 function dawn(manager:RoomManager,c:string,ids:{playerId:string;sessionToken:string}[]){
   for(let guard=0;guard<40&&manager.getRoom(c)!.phase==="reveal";guard++){
     const night=manager.getPublicState(c).night;
     if(!night)break;
     if(night.step==="peek"||night.step==="bow")for(const u of ids)manager.nightAct(c,u.playerId,u.sessionToken,night.step);
     else if(night.step==="dawn")vi.advanceTimersByTime(DAWN_MS+1);
     else{
       for(const u of ids){const mine=manager.getPrivateState(c,u.playerId).night;if(mine?.called&&!mine.raised)manager.nightAct(c,u.playerId,u.sessionToken,"rise");}
       for(const u of ids)if(manager.getPrivateState(c,u.playerId).night?.raised)manager.nightAct(c,u.playerId,u.sessionToken,"lower");
     }
   }
   expect(manager.getRoom(c)!.phase).toBe("team");
 }
 function setup(r:TableProfile){const ids=Array.from({length:r.n},(_,i)=>m.createRoom("Seat"+i));const c=ids[0].roomCode;expect(m.roomCodes()).toEqual([c]);const h=ids[0];m.configureTable(c,h.playerId,h.sessionToken,r);ids.slice(1).forEach(u=>m.setPlayerReady(c,u.playerId,u.sessionToken,true));m.startRoom(c,h.playerId,h.sessionToken);dawn(m,c,ids);const room=m.getRoom(c)!;const one=(id:string)=>ids.find(u=>u.playerId===id)!;const leader=()=>one(m.getPublicState(c).leaderId!);const propose=(q=room.questIndex,team=room.players.slice(0,r.sizes[q]).map(p=>p.id))=>{const h=leader();m.proposeTeam(c,h.playerId,h.sessionToken,team,q);return team};
 const vote=(fn:(id:string)=>boolean=()=>true)=>ids.filter(u=>!room.votes.has(u.playerId)).forEach(u=>{m.submitVote(c,u.playerId,u.sessionToken,fn(u.playerId))});
 const mission=(t:string[],bad:string[]=[])=>t.forEach(i=>{const u=one(i);m.submitMission(c,i,u.sessionToken,bad.includes(i))});return {ids,c,h,room,one,leader,propose,vote,mission}}
 for(let n=5;n<=10;n++)for(const k of ["classic","original"] as const)it(`${n}人 · ${k} 完整对局和再来一局`,()=>{const r=profile(n,k);const {c,h,ids,room,propose,vote,mission}=setup(r);expect(sideCounts(r).good+sideCounts(r).evil).toBe(n);expect(()=>m.configureTable(c,h.playerId,h.sessionToken,r)).toThrow();for(let j=0;j<3;j++){const t=propose();vote();mission(t);vi.advanceTimersByTime(6)}expect(room.phase).toBe("assassin");const a=room.players.find(p=>p.role==="assassin")!,target=room.players.find(p=>p.role==="merlin")!;m.chooseAssassinTarget(c,a.id,a.sessionToken,target.id);expect(room.winner).toBe("evil");m.restartRoom(c,h.playerId,h.sessionToken);expect(room.players.length).toBe(ids.length);expect(room.phase).toBe("lobby")});
 it("经典人数表", () => {
   expect(profile(5).sizes).toEqual([2, 3, 2, 3, 3]);
   expect(sideCounts(profile(9, "classic"))).toEqual({ good: 6, evil: 3 });
 });

 function winForEvil(kind: "missionFailure" | "vetoLoss", rules = profile(5, "classic")) {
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
     const totals = m.getPublicState(c).players;
     expect(totals.filter(p => p.record?.wins === (role === "merlin" ? 2 : 1))).toHaveLength(2);
     expect(totals.filter(p => p.record?.losses === 1)).toHaveLength(3);
     m.restartRoom(c, h.playerId, h.sessionToken);
     expect(m.getPublicState(c)).toMatchObject({ phase: "lobby", winner: null, revealedRoles: [], rejectCount: 0, score: { fail: 0 } });
     expect(m.getPublicState(c).winnerDetails).toBeUndefined();
   });

   it("无刺客时直接结算", () => {
     const { c } = winForEvil(kind, { ...profile(5), kind: "custom", roles: ["minion", "minion", "servant", "servant", "servant"] });
     vi.advanceTimersByTime(6);
     expect(m.getPublicState(c)).toMatchObject({ phase: "result", winner: "evil", winnerDetails: { kind } });
     expect(m.getPublicState(c).players.filter(p => p.record?.wins === 1)).toHaveLength(2);
   });
 });
 it("私有视野、断线与时间不代投；服务器原快照保存已提交选择",()=>{const {c,h,ids,room,propose,vote,mission}=setup(profile(5));const t=propose();const p=ids[1];m.submitVote(c,p.playerId,p.sessionToken,false);m.disconnectPlayer(p.playerId);vi.advanceTimersByTime(3600000);expect(room.votes.size).toBe(1);expect(room.votes.get(p.playerId)).toBe(false);const saved=parseRoomSnapshot(snapshotRoom(room,null));const other=new RoomManager([],undefined,{}, {privateTable:true});try{other.restoreRooms([saved],Date.now());for(const u of ids)other.rejoinRoom(c,u.playerId,u.sessionToken);expect(other.getRoom(c)?.votes.get(p.playerId)).toBe(false);expect(other.getPrivateState(c,p.playerId).role).toBe(m.getPrivateState(c,p.playerId).role)}finally{other.close()}
 m.rejoinRoom(c,p.playerId,p.sessionToken);vote();const u=ids.find(a=>t.includes(a.playerId))!;m.submitMission(c,u.playerId,u.sessionToken,false);m.disconnectPlayer(u.playerId);vi.advanceTimersByTime(3600000);expect(room.missionVotes.size).toBe(1);const pub=m.getPublicState(c);expect(pub.revealedRoles).toEqual([]);expect(pub.players[0]).not.toHaveProperty("role");expect(pub).not.toHaveProperty("missionVotes");expect(m.getPrivateState(c,h.playerId)).not.toHaveProperty("roles");const non=ids.find(i=>!t.includes(i.playerId))!;expect(()=>m.submitMission(c,non.playerId,non.sessionToken,false)).toThrow();expect(()=>m.submitMission(c,u.playerId,u.sessionToken,false)).toThrow();mission(t.filter(id=>id!==u.playerId));});
 it.each(["team", "vote", "mission"] as const)("刺客可以在 %s 阶段先掏枪再直接结算，其他人无权掏枪或刺杀", phase => {
   const { c, room, propose, vote } = setup({ ...profile(5, "classic"), kind: "custom", seconds: 10 });
   if (phase !== "team") propose();
   if (phase === "mission") vote();
   expect(room.phase).toBe(phase);
   const assassin = room.players.find(p => p.role === "assassin")!;
   const merlin = room.players.find(p => p.role === "merlin")!;
   const servant = room.players.find(p => p.role === "servant")!;
   expect(m.getPublicState(c).revealedRoles).toEqual([]);
   expect(m.getPublicState(c).gun).toBeNull();
   for (const p of room.players) expect(m.getPrivateState(c, p.id)).toMatchObject({ canDraw: p === assassin, armed: false });
   // The revolver stays in the drawer until the assassin draws it; nobody else may.
   expect(() => m.chooseAssassinTarget(c, assassin.id, assassin.sessionToken, merlin.id)).toThrow("左轮还没掏出来");
   for (const p of room.players.filter(p => p !== assassin)) expect(() => m.drawGun(c, p.id, p.sessionToken)).toThrow("只有刺客有枪");
   expect(() => m.drawGun(c, assassin.id, "s_" + "0".repeat(24))).toThrow();
   expect(room.phase).toBe(phase);
   m.drawGun(c, assassin.id, assassin.sessionToken);
   const drawn = m.getPublicState(c);
   expect(drawn).toMatchObject({ phase: "assassin", gun: { holder: assassin.id, early: true }, timer: { kind: "assassin" } });
   expect(drawn.revealedRoles.map(p => p.role).sort()).toEqual(["assassin", "minion"]);
   expect(() => m.drawGun(c, assassin.id, assassin.sessionToken)).toThrow("枪已经在你手里了");
   for (const p of room.players) expect(m.getPrivateState(c, p.id)).toMatchObject({ armed: p === assassin, canDraw: false, canAssassinate: p === assassin });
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
   // Fired too soon, a miss jams: the shooter falls and the target is unharmed.
   if (!hit) expect(result.winnerReason).toContain("炸膛");
   else expect(result.winnerReason).toContain("梅林死了");
   expect(() => m.chooseAssassinTarget(c, assassin.id, assassin.sessionToken, hit ? servant.id : merlin.id)).toThrow();
   vi.advanceTimersByTime(11_000);
   expect(m.getPublicState(c).phaseId).toBe(result.phaseId);
 });

 it("没有「随时掏枪」时，终局之前掏不出枪", () => {
   const { c, room, propose } = setup({ ...profile(5, "classic"), kind: "custom", seconds: 10, house: ["kin"] });
   const assassin = room.players.find(p => p.role === "assassin")!;
   const merlin = room.players.find(p => p.role === "merlin")!;
   expect(m.getPublicState(c).house).toEqual(["kin"]);
   expect(m.getPrivateState(c, assassin.id)).toMatchObject({ canDraw: false, armed: false });
   expect(() => m.drawGun(c, assassin.id, assassin.sessionToken)).toThrow("随时掏枪");
   expect(m.getPublicState(c)).toMatchObject({ phase: "team", gun: null });
   expect(() => m.chooseAssassinTarget(c, assassin.id, assassin.sessionToken, merlin.id)).toThrow();
   propose();
   expect(() => m.drawGun(c, assassin.id, assassin.sessionToken)).toThrow("随时掏枪");
   expect(m.getPublicState(c)).toMatchObject({ phase: "vote", gun: null });
 });

 it("终局仍会自动把左轮交到刺客手里，无论是否开启「随时掏枪」", () => {
   const rules = { ...profile(5, "classic"), kind: "custom" as const, seconds: 10, house: ["kin" as const] };
   const { c, room } = winForEvil("missionFailure", rules);
   const assassin = room.players.find(p => p.role === "assassin")!;
   expect(room.phase).toBe("missionResult");
   expect(m.getPublicState(c).gun).toBeNull();
   vi.advanceTimersByTime(6);
   expect(m.getPublicState(c)).toMatchObject({ phase: "assassin", gun: { holder: assassin.id, early: false } });
   expect(m.getPrivateState(c, assassin.id)).toMatchObject({ armed: true, canAssassinate: true, canDraw: false });
 });

 it("入夜仪式：逐个角色点名，只有被叫到的人抬头后才看见烛火", () => {
   const r = profile(5, "classic");
   expect(r.house).toEqual(["kin", "quickDraw"]);
   const ids = Array.from({ length: r.n }, (_, i) => m.createRoom("Seat" + i));
   const c = ids[0].roomCode, h = ids[0];
   m.configureTable(c, h.playerId, h.sessionToken, r);
   ids.slice(1).forEach(u => m.setPlayerReady(c, u.playerId, u.sessionToken, true));
   m.startRoom(c, h.playerId, h.sessionToken);
   const room = m.getRoom(c)!;
   const token = (id: string) => ids.find(u => u.playerId === id)!.sessionToken;
   const act = (id: string, action: "peek" | "bow" | "rise" | "lower") => m.nightAct(c, id, token(id), action);
   expect(room.phase).toBe("reveal");
   expect(room.night?.plan).toEqual(["peek", "bow", "evil", "gun", "merlin", "kin", "dawn"]);
   expect(m.getPublicState(c).night).toMatchObject({ step: "peek", done: [], looking: false, paused: false });
   for (const u of ids) expect(m.getPrivateState(c, u.playerId).night).toBeNull();
   expect(() => act(ids[0].playerId, "rise")).toThrow();

   // Everyone has to look at their card, and then everyone lowers their head.
   act(ids[0].playerId, "peek");
   expect(m.getPublicState(c).night).toMatchObject({ step: "peek", done: [ids[0].playerId] });
   for (const u of ids.slice(1)) act(u.playerId, "peek");
   expect(m.getPublicState(c).night).toMatchObject({ step: "bow", done: [] });
   expect(() => act(ids[0].playerId, "peek")).toThrow("先把牌翻开看一眼");
   for (const u of ids.slice(0, -1)) act(u.playerId, "bow");
   expect(m.getPublicState(c).night).toMatchObject({ step: "bow", done: ids.slice(0, -1).map(u => u.playerId) });
   act(ids.at(-1)!.playerId, "bow");

   // The raven calls the conspirators: Oberon stays asleep, and nobody learns who was called.
   const night = m.getPublicState(c).night!;
   expect(night).toMatchObject({ step: "evil", raised: 0, looking: false });
   expect(night).not.toHaveProperty("called");
   const evil = room.players.filter(p => p.role === "minion" || p.role === "assassin");
   for (const u of ids) expect(m.getPrivateState(c, u.playerId).night).toEqual({ called: evil.some(p => p.id === u.playerId), raised: false, lit: [], flame: null });
   // Raising out of turn is accepted quietly: it moves nothing and is only counted at dawn.
   const bystander = room.players.find(p => !evil.includes(p))!;
   act(bystander.id, "rise");
   expect(m.getPublicState(c).night).toMatchObject({ step: "evil", raised: 0, looking: false, restless: 0 });
   expect(m.getPrivateState(c, bystander.id).night).toMatchObject({ called: false, raised: false, lit: [], flame: null });
   for (const p of evil) act(p.id, "rise");
   expect(m.getPublicState(c).night).toMatchObject({ raised: 2, looking: true });
   for (const p of evil) {
     const mine = m.getPrivateState(c, p.id).night!;
     expect(mine).toMatchObject({ called: true, raised: true, flame: "red" });
     expect([...mine.lit].sort()).toEqual(evil.filter(o => o.id !== p.id).map(o => o.id).sort());
   }
   for (const p of room.players.filter(p => !evil.includes(p))) expect(m.getPrivateState(c, p.id).night).toMatchObject({ called: false, raised: false, lit: [], flame: null });
   for (const p of evil) act(p.id, "lower");
   expect(m.getPublicState(c).night).toMatchObject({ step: "gun", raised: 0, looking: false });

   const assassin = room.players.find(p => p.role === "assassin")!;
   const merlin = room.players.find(p => p.role === "merlin")!;
   const servants = room.players.filter(p => p.role === "servant");
   expect(m.getPrivateState(c, assassin.id).night).toMatchObject({ called: true, raised: false });
   expect(m.getPrivateState(c, merlin.id).night).toMatchObject({ called: false, lit: [], flame: null });
   vi.advanceTimersByTime(60_000);
   expect(m.getPublicState(c).night).toMatchObject({ step: "gun", raised: 0, looking: false });
   act(assassin.id, "rise");
   expect(m.getPublicState(c).night).toMatchObject({ step: "gun", raised: 1, looking: true });
   expect(m.getPrivateState(c, assassin.id).night).toMatchObject({ called: true, raised: true, flame: "red", lit: [evil.find(p => p !== assassin)!.id] });
   act(assassin.id, "lower");
   expect(m.getPublicState(c).night).toMatchObject({ step: "merlin", raised: 0, looking: false });

   act(merlin.id, "rise");
   expect(m.getPublicState(c).night).toMatchObject({ step: "merlin", looking: true });
   const seen = m.getPrivateState(c, merlin.id).night!;
   expect(seen).toMatchObject({ called: true, raised: true, flame: "red" });
   expect([...seen.lit].sort()).toEqual(evil.map(p => p.id).sort());
   act(merlin.id, "lower");
   expect(m.getPublicState(c).night).toMatchObject({ step: "kin", raised: 0, looking: false });

   for (const p of servants) {
     expect(m.getPrivateState(c, p.id).night).toMatchObject({ called: true, raised: false });
     act(p.id, "rise");
   }
   expect(m.getPublicState(c).night).toMatchObject({ step: "kin", looking: true });
   for (const p of servants) {
     const mine = m.getPrivateState(c, p.id).night!;
     expect(mine).toMatchObject({ called: true, raised: true, flame: "gold" });
     const others = servants.filter(o => o !== p).map(o => o.id);
     expect(mine.lit).toHaveLength(1);
     expect(others).toContain(mine.lit[0]);
   }
   // Putting your own head down only ends your look: the other villager still sees their friend.
   const restless = m.getPublicState(c).night!.restless;
   act(servants[0].id, "lower");
   expect(m.getPublicState(c).night).toMatchObject({ step: "kin", looking: true, restless });
   expect(m.getPrivateState(c, servants[0].id).night).toMatchObject({ called: true, raised: false, lit: [], flame: null });
   expect(m.getPrivateState(c, servants[1].id).night).toMatchObject({ called: true, raised: true, flame: "gold" });
   act(servants[1].id, "lower");
   // The bystander who rose out of turn earlier is counted now that dawn has come.
   expect(m.getPublicState(c).night).toMatchObject({ step: "dawn", raised: 0, looking: false, restless: restless + 1 });
   expect(m.getPrivateState(c, servants[1].id).night).toBeNull();
   vi.advanceTimersByTime(DAWN_MS - 1);
   expect(room.phase).toBe("reveal");
   vi.advanceTimersByTime(1);
   expect(room.phase).toBe("team");
   expect(m.getPublicState(c).night).toBeNull();
   // After the night the table is on its own memory: no notes rule, no reminder.
   expect(m.getPrivateState(c, merlin.id)).toMatchObject({ night: null, knowledge: "", knowledgeInfo: { kind: "none" } });
 });

 it("「速夜」所有被叫到的人同时抬头，各看各的烛火", () => {
   const ids = Array.from({ length: 5 }, (_, i) => m.createRoom("Seat" + i));
   const c = ids[0].roomCode, h = ids[0];
   // A preset is re-applied wholesale; house rules only stick on a custom profile.
   m.configureTable(c, h.playerId, h.sessionToken, { ...profile(5, "classic"), kind: "custom", house: ["quickNight", "kin"] });
   ids.slice(1).forEach(u => m.setPlayerReady(c, u.playerId, u.sessionToken, true));
   m.startRoom(c, h.playerId, h.sessionToken);
   const room = m.getRoom(c)!;
   expect(m.getPublicState(c).house).toEqual(["kin", "quickNight"]);
   expect(room.night?.plan).toEqual(["peek", "bow", "together", "dawn"]);
   ids.forEach(u => m.nightAct(c, u.playerId, u.sessionToken, "peek"));
   ids.forEach(u => m.nightAct(c, u.playerId, u.sessionToken, "bow"));
   expect(m.getPublicState(c).night).toMatchObject({ step: "together", raised: 0, looking: false });
   for (const u of ids) expect(m.getPrivateState(c, u.playerId).night).toMatchObject({ called: true, raised: false, lit: [], flame: null });
   // The first to raise does not see yet; sight comes once everyone called is up.
   m.nightAct(c, ids[0].playerId, ids[0].sessionToken, "rise");
   expect(m.getPublicState(c).night).toMatchObject({ raised: 1, looking: false });
   expect(m.getPrivateState(c, ids[0].playerId).night).toMatchObject({ raised: false, lit: [], flame: null });
   for (const u of ids.slice(1)) m.nightAct(c, u.playerId, u.sessionToken, "rise");
   expect(m.getPublicState(c).night).toMatchObject({ raised: 5, looking: true });
   for (const u of ids) {
     const p = room.players.find(x => x.id === u.playerId)!;
     const mine = m.getPrivateState(c, u.playerId).night!;
     expect(mine).toMatchObject({ called: true, raised: true });
     if (p.role === "assassin") expect(mine).toMatchObject({ flame: "red", lit: [room.players.find(x => x.role === "minion")!.id] });
     else if (p.role === "minion") expect(mine).toMatchObject({ flame: "red", lit: [room.players.find(x => x.role === "assassin")!.id] });
     else if (p.role === "merlin") expect([...mine.lit].sort()).toEqual([room.players.find(x => x.role === "assassin")!.id, room.players.find(x => x.role === "minion")!.id].sort());
     else if (p.role === "servant") expect(mine).toMatchObject({ flame: "gold" });
     else expect(mine).toMatchObject({ flame: null, lit: [] });
   }
   ids.forEach(u => m.nightAct(c, u.playerId, u.sessionToken, "lower"));
   expect(m.getPublicState(c).night).toMatchObject({ step: "dawn" });
   vi.advanceTimersByTime(DAWN_MS + 1);
   expect(room.phase).toBe("team");
   expect(m.getPublicState(c).night).toBeNull();
 });

 it("入夜中途的快照会保存夜晚进度，恢复后从原处继续", () => {
   const r = profile(5, "classic");
   const ids = Array.from({ length: r.n }, (_, i) => m.createRoom("Seat" + i));
   const c = ids[0].roomCode, h = ids[0];
   m.configureTable(c, h.playerId, h.sessionToken, r);
   ids.slice(1).forEach(u => m.setPlayerReady(c, u.playerId, u.sessionToken, true));
   m.startRoom(c, h.playerId, h.sessionToken);
   ids.forEach(u => m.nightAct(c, u.playerId, u.sessionToken, "peek"));
   ids.forEach(u => m.nightAct(c, u.playerId, u.sessionToken, "bow"));
   expect(m.getPublicState(c).night).toMatchObject({ step: "evil" });
   const saved = parseRoomSnapshot(snapshotRoom(m.getRoom(c)!, null));
   expect(saved).toMatchObject({ phase: "reveal", night: { plan: ["peek", "bow", "evil", "gun", "merlin", "kin", "dawn"], index: 2, done: [] }, house: ["kin", "quickDraw"] });
   m.close();
   m = new RoomManager([], undefined, {}, { privateTable: true });
   m.restoreRooms([saved], Date.now());
   expect(m.getRoom(c)).toMatchObject({ phase: "reveal", recovery: expect.any(Object) });
   for (const u of ids) m.rejoinRoom(c, u.playerId, u.sessionToken);
   const restored = m.getRoom(c)!;
   expect(restored.recovery).toBeUndefined();
   expect(restored.phase).toBe("reveal");
   // The saved night is brought back and parked until every seat is back, then resumes its call.
   expect(restored.night?.plan[restored.night.index]).toBe("evil");
   expect(m.getPublicState(c)).toMatchObject({ night: { step: "evil", paused: false }, timer: null });
   vi.advanceTimersByTime(60_000);
   expect(m.getPublicState(c).night).toMatchObject({ step: "evil", looking: false });
   const called = ids.filter(u => m.getPrivateState(c, u.playerId).night?.called);
   called.forEach(u => m.nightAct(c, u.playerId, u.sessionToken, "rise"));
   expect(m.getPublicState(c).night).toMatchObject({ step: "evil", looking: true });
   called.forEach(u => m.nightAct(c, u.playerId, u.sessionToken, "lower"));
   expect(m.getPublicState(c).night).toMatchObject({ step: "gun" });
   expect(restored.phase).toBe("reveal");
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
 it("拒绝错牌、非主持设置、入桌中开第二张桌和中途添加 NPC",()=>{const r=profile(5);expect(profileSchema.safeParse({...r,roles:r.roles.slice(1)}).success).toBe(false);const {c,ids,h}=setup(r);expect(()=>m.configureTable(c,ids[1].playerId,ids[1].sessionToken,r)).toThrow();expect(()=>m.createRoom("X")).toThrow();expect(m.roomCodes()).toEqual([c]);expect(()=>m.addAIPlayers(c,h.playerId,h.sessionToken,1)).toThrow()});
});
