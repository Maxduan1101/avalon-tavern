import crypto, { randomBytes } from "node:crypto";
import { nicknameKey } from "../shared/leaderboard";
import {
  ASSASSINATION_DURATION_MS,
  assertPlayerCount,
  buildRoles,
  getTeamSize,
  isForcedLaunch,
  lockedEvilWin,
  MISSION_RESULT_DURATION_MS,
  PROPOSAL_REJECTION_DURATION_MS,
  ROLE_DEFS,
  ROLE_REVEAL_DURATION_MS,
  shuffle,
  TEAM_SELECTION_DURATION_MS,
  type PrivatePlayerState,
  type PublicRoomState,
  type TimerKind,
  type Winner,
  type WinnerDetails,
} from "../shared/game";
import { TABLE_CODE, profile, profileSchema, force, type TableProfile } from "../shared/tableProfile";
import { AVATARS, HOUSE_AVATARS, DEFAULT_AVATAR, avatarForSeat, isAnimal, type Avatar } from "../shared/tavern";
import { missionResultDuration } from "../shared/dealClock";
import { GameError } from "../shared/errors";
import { clearRoomAI, scheduleRoomAI } from "./roomAI";
import { npcTarget } from "./domain/npcStrategy";
import { RoomRecovery } from "./roomRecovery";
import { settleHouse } from "../shared/houseRules";
import { NightEngine } from "./nightEngine";
import { RoomSaloon, seatPoint } from "./saloon";
import type { SceneEcho, SceneOp } from "../shared/saloon";
import { roomFromSnapshot, type RoomSnapshot, type SavedTimer } from "./infrastructure/roomSnapshot";
import { MAX_AWAY_RECORDS, type PlayerInternal, type RoomInternal, type RoomTimerInternal } from "./roomTypes";
import { privatePlayerState, publicRoomState } from "./roomViews";
import { assassinationOpen, canWithdrawProposal, evaluateMission, evaluateProposalVote, forcedProposalHistory, type ProposalVoteDecision } from "./domain/roomRules";
import type { JoinResult, RemovedPlayer, SessionSyncResult } from "./domain/roomContracts";
import { buildSpeechOrder, findNextLeaderIndex, nextOpenQuestIndex, resolveQuestIndex } from "./domain/roomFlow";
import type { TeamDraft } from "../shared/tableFrame";

export type { JoinResult, RemovedPlayer, SessionSyncResult } from "./domain/roomContracts";
const PRIVATE_LOBBY_OFFLINE_MS=5*60_000;
const MAX_STORED_ROOMS = 200; // RoomStore's SQLite row limit includes inactive modes.
const VOTE_TIMER_MS = 30_000;
const MISSION_TIMER_MS = 30_000;
const SPEECH_TIMER_MS = 60_000;
const AI_NAMES = ["云", "清", "星", "北", "月", "青", "南", "林", "墨", "江", "松", "长"].flatMap(prefix =>
  ["舟", "岚", "河", "羽", "溪", "川", "影", "棠", "雪", "歌"].map(suffix => `${prefix}${suffix}`),
);

export interface Ack {
  ok: boolean;
  error?: string;
}

export interface RoomTimingOptions {
  revealDurationMs?: number;
  resultDurationMs?: number;
  proposalResultDurationMs?: number;
  /** Override the dealer-paced NPC turn for headless tavern tests. */
  npcBallotDelayMs?: number;
}

export interface RoomLimits {
  privateTable?: boolean;
  /** Give each private tavern its own invitation code instead of sharing the fixed table. */
  tavernRooms?: boolean;
  animalPack?: boolean;
  maxRooms?: number;
  offlineTtlMs?: number;
  resultTtlMs?: number;
  codeLength?: number;
}

type RandomSource = () => number;

function secureRandom(): number {
  return randomBytes(4).readUInt32BE(0) / 0x1_0000_0000;
}

export class RoomManager {
  private rooms = new Map<string, RoomInternal>();
  // Switching modes leaves the other mode's SQLite rows intact and unreachable.
  private inactiveCodes = new Set<string>();
  private playerToRoom = new Map<string, string>();
  private storageFailed = false;
  private privateLobbyTimers = new Map<string,NodeJS.Timeout>();
  private recovery = new RoomRecovery((room, timer, remainingMs) => this.resumeRecoveredRoom(room, timer, remainingMs));
  private nightEngine = new NightEngine({
    // Dawn hands straight over to the first leader's team pick.
    finish: room => {
      if (this.rooms.get(room.code) !== room || this.storageFailed) return;
      this.startTeamPhase(room);
      this.notifyRoomChanged(room.code);
    },
  });

  constructor(
    private readonly localUrls: string[],
    private onRoomChanged?: (roomCode: string) => void,
    private readonly timing: RoomTimingOptions = {},
    private readonly limits: RoomLimits = {},
    private readonly random: RandomSource = secureRandom,
  ) {}

  private get fixedTable(): boolean {
    return !!this.limits.privateTable && !this.limits.tavernRooms;
  }

  private get roomCapacity(): number {
    return Math.min(this.limits.maxRooms ?? MAX_STORED_ROOMS, MAX_STORED_ROOMS - this.inactiveCodes.size);
  }

  private expired(now: number, idleSince: number | null, completedAt: number | null): boolean {
    return !this.fixedTable && (
      (idleSince !== null && now - idleSince >= (this.limits.offlineTtlMs ?? 10 * 60_000)) ||
      (completedAt !== null && now - completedAt >= (this.limits.resultTtlMs ?? 30 * 60_000))
    );
  }

  assertHealthy(): void {
    if (this.storageFailed) throw new GameError("STORAGE_UNAVAILABLE", "对局保存不可用，服务已暂停，请联系房主或管理员。");
  }

  halt(): void {
    this.storageFailed = true;
    this.close();
  }

  setRoomChangeListener(listener: ((roomCode: string) => void) | undefined): void {
    this.onRoomChanged = listener;
  }

  roomCodes(): string[] { return [...this.rooms.keys()]; }

  roomCodeOf(playerId: string): string | null { return this.playerToRoom.get(playerId) ?? null; }

  /** Fixtures and glasses are transient. Drink effects last for the player's stay. */
  saloonAct(code: string, playerId: string, pos: { x: number; z: number } | undefined, op: SceneOp): SceneEcho {
    const room = this.requireRoom(code);
    const seat = room.players.findIndex(player => player.id === playerId && player.connected);
    if (seat < 0 || room.recovery) throw new GameError("SESSION_INVALID", "请先恢复当前玩家会话。");
    const saloon = room.saloon ?? (room.saloon = new RoomSaloon());
    return saloon.act(playerId, pos ?? seatPoint(seat, room.players.length), op, Date.now(), room.phase);
  }

  restoreRooms(snapshots: RoomSnapshot[], checkpointAt: number): string[] {
    if (this.rooms.size || this.inactiveCodes.size || snapshots.length > MAX_STORED_ROOMS) throw new Error("Invalid recovery state.");
    for (const snapshot of snapshots) {
      const sameMode = this.limits.privateTable
        ? snapshot.tableRules && (snapshot.code === TABLE_CODE) === this.fixedTable
        : !snapshot.tableRules;
      if (!sameMode) this.inactiveCodes.add(snapshot.code);
    }
    if (snapshots.length - this.inactiveCodes.size > this.roomCapacity) throw new Error("Invalid recovery state.");
    const expired: string[] = [];
    const now = Date.now();
    for (const snapshot of snapshots) {
      if (this.inactiveCodes.has(snapshot.code)) continue;
      if (this.expired(now, snapshot.idleSince ?? checkpointAt, snapshot.completedAt)) {
        expired.push(snapshot.code);
        continue;
      }
      if (snapshot.players.some(player => this.playerToRoom.has(player.id))) throw new Error("Duplicate recovered player.");
      const room = roomFromSnapshot(snapshot, this.localUrls);
      // roomFromSnapshot keeps only the saved form; the live engine state is rebuilt here.
      if (!room.night && snapshot.night) this.nightEngine.fromSave(snapshot.night, room);
      this.rooms.set(room.code, room);
      room.players.forEach(player => this.playerToRoom.set(player.id, room.code));
      if(room.tableRules && room.phase==="lobby"){
        if(!room.players.length)continue; // No seats to recover; retained rules can be used immediately.
        const allPreviouslyOffline=room.players.every(p=>!p.connected);
        for(const p of room.players){
          // Legacy snapshots did not record individual times. Whole-table idleness proves a lower bound,
          // otherwise a legacy offline seat receives a full grace period starting at migration.
          p.lobbyOfflineSince=Math.min(now,p.connected?checkpointAt:
            p.lobbyOfflineSince??(allPreviouslyOffline?room.idleSince??now:now));
        }
      }
      this.recovery.begin(room, snapshot, Math.min(now, checkpointAt));
    }
    return expired;
  }

  private resumeRecoveredRoom(room: RoomInternal, timer: SavedTimer | null, remainingMs: number): void {
    if (this.rooms.get(room.code) !== room || this.storageFailed) return;
    if (room.phase === "lobby") {
      if(room.tableRules){
        if(!this.expirePrivateLobbySeats(room))this.notifyRoomChanged(room.code);
        return;
      }
      for (const player of [...room.players]) if (!player.connected && !player.isAI) this.removeLobbyPlayer(room, player.id);
    } else {
      if (room.night) this.nightEngine.resume(room);
      else if (timer) this.startPhaseTimer(room, timer.kind, timer.label, timer.durationMs, timer.speakerId, remainingMs);
      this.resolveOfflinePlayerActions(room);
    }
    this.notifyRoomChanged(room.code);
  }

  /** Keeps only the house rules whose requirements this table can still meet. */
  /** 换人数：角色与数值按新人数取预设，东家勾过的本桌规矩原样带过去，再按新角色表结算。 */
  private resizeTable(room: RoomInternal, n: number): void {
    const house = room.tableRules?.house ?? [];
    room.targetPlayerCount = n;
    room.tableRules = structuredClone(room.profiles?.[n] ?? profile(n));
    room.tableRules.house = settleHouse({ roles: room.tableRules.roles }, house).active;
    this.settleRoomHouse(room);
  }

  private settleRoomHouse(room: RoomInternal): void {
    if (!room.tableRules) return;
    room.tableRules.house = settleHouse({ roles: room.tableRules.roles }, room.tableRules.house).active;
    room.house = room.tableRules.house;
  }

  createRoom(name: string, targetPlayerCount = 5, avatar?: Avatar): JoinResult {
    this.assertHealthy();
    if (this.fixedTable && this.rooms.has(TABLE_CODE)) return this.joinRoom(TABLE_CODE, name, avatar);
    if (this.rooms.size >= this.roomCapacity) throw new Error("当前房间已达上限，请稍后再试。");
    const normalizedTargetPlayerCount = this.normalizePlayerCount(targetPlayerCount);
    const code = this.fixedTable ? TABLE_CODE : this.uniqueRoomCode();
    const player = this.createPlayer(name, true, false, 0, avatar);
    const room: RoomInternal = {
      phaseId: `phase_${randomBytes(16).toString("hex")}`,
      revision: 0,
      instanceId: randomBytes(16).toString("hex"),
      code,
      hostId: player.id,
      targetPlayerCount: normalizedTargetPlayerCount,
      ...(this.limits.privateTable?(()=>{const p=profile(normalizedTargetPlayerCount);const house=settleHouse({roles:p.roles},p.house).active;return {tableRules:{...p,house},profiles:{},house};})():{}),
      phase: "lobby",
      players: [player],
      leaderIndex: 0,
      questIndex: 0,
      rejectCount: 0,
      score: { success: 0, fail: 0 },
      proposal: [],
      votes: new Map(),
      missionVotes: new Map(),
      history: [],
      winner: null,
      winnerReason: "",
      localUrls: this.localUrls,
      timer: null,
      speechOrder: [],
      speechIndex: 0,
      speechNextLeaderIndex: null,
      idleSince: null,
      completedAt: null,
    };
    this.rooms.set(code, room);
    this.playerToRoom.set(player.id, code);
    return { roomCode: code, playerId: player.id, sessionToken: player.sessionToken };
  }

  joinRoom(code: string, name: string, avatar?: Avatar): JoinResult {
    const room = this.requireRoom(code);
    if (room.recovery) throw new GameError("ROOM_RECOVERING", "房间正在恢复连接，请稍候。");
    if (room.phase !== "lobby") throw new Error("游戏已经开始，不能加入。");
    if (room.players.length >= (room.tableRules?10:room.targetPlayerCount)) throw new Error("房间人数已满。");
    const safeName = this.normalizePlayerName(name);
    const nameKey = nicknameKey(safeName);
    if (room.players.some((player) => nicknameKey(player.name) === nameKey)) {
      throw new Error("房间内已有同名玩家。");
    }

    if (room.tableRules && room.players.length >= room.targetPlayerCount) {this.resizeTable(room, room.targetPlayerCount + 1);room.players.forEach(p=>p.ready=p.isAI);}
    const firstInVacant=!!room.tableRules&&!room.players.length;
    const player = this.createPlayer(safeName, firstInVacant, false, room.players.length, avatar);
    // A nickname can restore a score, never an old session, role or privilege.
    const scores = room.awayRecords;
    if (scores) {
      const i = scores.findIndex(entry => nicknameKey(entry.name) === nameKey);
      if (i >= 0) player.record = scores.splice(i, 1)[0].record;
    }
    if(firstInVacant)room.hostId=player.id;
    room.players.push(player);
    room.idleSince = null;
    this.playerToRoom.set(player.id, room.code);
    return { roomCode: room.code, playerId: player.id, sessionToken: player.sessionToken };
  }

  addAIPlayers(code: string, hostId: string, token: string, count: number): void {
    const room = this.requireAuthedRoom(code, hostId, token);
    this.assertHost(room, hostId);
    if (room.phase !== "lobby") throw new Error("只能在大厅添加 NPC。");
    if (!Number.isInteger(count) || count < 1) throw new Error("NPC 数量无效。");
    if (room.players.length + count > room.targetPlayerCount) throw new Error("空座不足。");

    const names = new Set(room.players.map((player) => nicknameKey(player.name)));
    const roster: readonly Avatar[] = this.limits.animalPack ? AVATARS : HOUSE_AVATARS;
    // A restored room may still contain animal IDs when this server has no optional art.
    // Count the same fallback outfits the clients show, without rewriting saved choices.
    const visible = room.players.map(({ avatar, position }) =>
      !avatar || (!this.limits.animalPack && isAnimal(avatar)) ? avatarForSeat(position) : avatar);
    const usage = roster.map(id => visible.filter(avatar => avatar === id).length);
    for (let i = 0; i < count; i += 1) {
      const availableNames = AI_NAMES.filter(name => !names.has(nicknameKey(name)));
      const name = availableNames[crypto.randomInt(availableNames.length)];
      names.add(nicknameKey(name));
      // Prefer unused outfits, then distribute repeats evenly at larger tables.
      const least = Math.min(...usage);
      const outfits = roster.filter((_, index) => usage[index] === least);
      const outfit = outfits[crypto.randomInt(outfits.length)];
      usage[roster.indexOf(outfit)]++;
      const aiPlayer = this.createPlayer(name, false, true, room.players.length, outfit);
      room.players.push(aiPlayer);
      this.playerToRoom.set(aiPlayer.id, room.code);
    }
  }

  setTargetPlayerCount(code: string, hostId: string, token: string, targetPlayerCount: number): void {
    const room = this.requireAuthedRoom(code, hostId, token);
    this.assertHost(room, hostId);
    if (room.phase !== "lobby") throw new Error("只能在大厅调整人数。");
    const normalizedTargetPlayerCount = this.normalizePlayerCount(targetPlayerCount);
    if (normalizedTargetPlayerCount < room.players.length) throw new Error("目标人数不能少于当前玩家数。");
    room.targetPlayerCount = normalizedTargetPlayerCount;
    if(room.tableRules){this.resizeTable(room, normalizedTargetPlayerCount);room.players.forEach(p=>p.ready=p.isAI);}
  }

  configureTable(code:string,id:string,token:string,r:TableProfile):void {
    const room=this.requireAuthedRoom(code,id,token); this.assertHost(room,id);
    if(!room.tableRules || room.phase!=="lobby" || room.targetPlayerCount!==r.n)throw new Error("只能在等待时设置当前人数的规则。");
    const v=profileSchema.parse(r);
    // A preset decides the roles and numbers; the house rules the host ticked are kept either way.
    if(v.kind!=="custom"){const preset=profile(v.n,v.kind);v.roles=preset.roles;v.sizes=preset.sizes;v.fails=preset.fails;v.tiePass=preset.tiePass;v.leaderYes=preset.leaderYes;v.anyQuest=preset.anyQuest;v.rejection=preset.rejection;v.attempts=preset.attempts;v.seconds=preset.seconds;}
    // House rules still have to suit the roles actually seated at this table.
    v.house=settleHouse({roles:v.roles},v.house).active;
    (room.profiles??={})[v.n]=structuredClone(v);room.tableRules=v;room.house=v.house;room.players.forEach(p=>p.ready=p.isAI);
  }

  setPlayerAvatar(code: string, playerId: string, token: string, avatar: Avatar): void {
    const room = this.requireAuthedRoom(code, playerId, token);
    if (room.phase !== "lobby") throw new GameError("WRONG_PHASE", "只能在大厅更换形象。");
    this.requirePlayer(room, playerId).avatar = avatar;
  }

  setPlayerReady(code: string, playerId: string, token: string, ready: boolean): void {
    if (typeof ready !== "boolean") throw new Error("准备状态无效。");
    const room = this.requireAuthedRoom(code, playerId, token);
    const player = this.requirePlayer(room, playerId);
    if (room.tableRules && room.phase === "result") {
      // After the reveal, "ready" means "I am done reading, wake me for the next round".
      if (ready && !player.connected) throw new Error("玩家不在线。");
      player.ready = ready;
      this.maybeRoundOver(room);
      return;
    }
    if (room.phase !== "lobby") throw new Error("只能在大厅设置准备状态。");
    if (player.isHost) throw new Error("房主不需要准备。");
    player.ready = ready;
  }

  /** Once every guest still online has toasted the round, the table returns to the lobby. */
  private maybeRoundOver(room: RoomInternal): void {
    if (!room.tableRules || room.phase !== "result") return;
    const down = room.players.filter(candidate => candidate.connected && !candidate.isHost && !candidate.isAI);
    const host = room.players.find(candidate => candidate.id === room.hostId);
    if (!down.length || !host || !down.every(candidate => candidate.ready)) return;
    this.restartRoom(room.code, host.id, host.sessionToken);
  }

  rejoinRoom(code: string, playerId: string, sessionToken: string): JoinResult {
    return this.syncPlayerSession(code, playerId, sessionToken).result;
  }

  validatePlayerSession(code: string, playerId: string, sessionToken: string): void {
    this.requireAuthedRoom(code, playerId, sessionToken);
  }

  syncPlayerSession(code: string, playerId: string, sessionToken: string): SessionSyncResult {
    const room = this.requireRoom(code);
    const player = this.requirePlayer(room, playerId);
    this.assertToken(player, sessionToken);
    if(room.tableRules && room.phase==="lobby"&&!room.recovery&&!player.connected&&
       player.lobbyOfflineSince!=null&&Date.now()-player.lobbyOfflineSince>=PRIVATE_LOBBY_OFFLINE_MS){
      this.expirePrivateLobbySeats(room);
      if(!room.players.includes(player))throw new GameError("PLAYER_NOT_FOUND","大厅座位已离线超过五分钟，请重新入座。");
    }
    const connectedChanged = !player.connected;
    player.connected = true;
    if(room.tableRules)player.lobbyOfflineSince=null;
    room.idleSince = null;
    this.recovery.reconnected(room);
    if(room.night)this.nightEngine.resume(room);
    if(room.tableRules)this.schedulePrivateLobbyExpiry(room);
    if (connectedChanged && room.tableRules) this.simulateAI(code);
    return {
      result: { roomCode: room.code, playerId: player.id, sessionToken: player.sessionToken },
      connectedChanged,
    };
  }

  disconnectPlayer(playerId: string): string | null {
    const roomCode = this.playerToRoom.get(playerId);
    if (!roomCode) return null;

    const room = this.rooms.get(roomCode);
    if (!room) return null;

    const player = room.players.find((candidate) => candidate.id === playerId);
    if (player) {
      if(room.tableRules&&room.phase==="lobby")player.lobbyOfflineSince??=Date.now();
      player.connected = false;
      this.trackIdleRoom(room);
      if(room.tableRules)this.schedulePrivateLobbyExpiry(room);
      // The night stands still while a seat is empty, so nobody misses their one look.
      if (room.night) this.nightEngine.pause(room);
      if (!room.recovery) this.resolveDisconnectedAction(room, player);
      return room.code;
    }
    return null;
  }

  leaveRoom(code: string, playerId: string, token: string): string | null {
    const room = this.requireAuthedRoom(code, playerId, token, true);
    const player = this.requirePlayer(room, playerId);

    if (room.phase !== "lobby") {
      player.connected = false;
      room.saloon?.drop(playerId);
      this.trackIdleRoom(room);
      // Leaving for good is not a dropped connection: the night stops waiting for this seat.
      if (room.night) this.nightEngine.leave(room, playerId);
      if (!room.tableRules && room.phase === "assassin" && player.role === "assassin") {
        this.finishAssassination(room, "assassinLeft");
        return room.code;
      }
      if (room.recovery) {
        room.recovery.expectedPlayerIds = room.recovery.expectedPlayerIds.filter(id => id !== playerId);
        this.recovery.reconnected(room);
        return room.code;
      }
      this.resolveDisconnectedAction(room, player);
      return room.code;
    }

    if (room.recovery) room.recovery.expectedPlayerIds = room.recovery.expectedPlayerIds.filter(id => id !== playerId);
    const changedRoomCode = this.removeLobbyPlayer(room, playerId);
    this.recovery.reconnected(room);
    if(room.tableRules)this.schedulePrivateLobbyExpiry(room);
    return changedRoomCode;
  }

  removeDisconnectedLobbyPlayer(playerId: string): string | null {
    const roomCode = this.playerToRoom.get(playerId);
    if (!roomCode) return null;

    const room = this.rooms.get(roomCode);
    if (!room) return null;

    const player = room.players.find((candidate) => candidate.id === playerId);
    if (!player || room.tableRules || room.phase !== "lobby" || player.connected || room.recovery) return null;
    return this.removeLobbyPlayer(room, playerId);
  }

  getRoom(code: string): RoomInternal | null {
    return this.rooms.get(code.toUpperCase()) ?? null;
  }

  markChanged(code: string): void {
    const room = this.getRoom(code);
    if (room) room.revision += 1;
  }

  close(): void {
    for(const timer of this.privateLobbyTimers.values())clearTimeout(timer);
    this.privateLobbyTimers.clear();
    for (const room of this.rooms.values()) {
      this.recovery.cancel(room);
      this.nightEngine.cancel(room);
      this.clearTimer(room);
      this.clearAISimulation(room);
    }
  }

  cleanupExpiredRooms(now = Date.now()): { code: string; playerIds: string[] }[] {
    if (this.storageFailed) return [];
    const expired: { code: string; playerIds: string[] }[] = [];
    for (const room of this.rooms.values()) {
      if (!this.expired(now, room.idleSince, room.completedAt)) continue;
      expired.push({ code: room.code, playerIds: room.players.map(player => player.id) });
      this.clearPrivateLobbyExpiry(room.code);
      this.nightEngine.cancel(room);
      this.recovery.cancel(room);
      this.clearTimer(room);
      this.clearAISimulation(room);
      this.rooms.delete(room.code);
      this.playerToRoom.forEach((roomCode, id) => { if (roomCode === room.code) this.playerToRoom.delete(id); });
    }
    return expired;
  }

  private trackIdleRoom(room: RoomInternal): void {
    if (!room.players.some(player => !player.isAI && player.connected)) room.idleSince ??= Date.now();
  }

  getPublicState(code: string): PublicRoomState {
    return publicRoomState(this.requireRoom(code));
  }

  getPrivateState(code: string, playerId: string): PrivatePlayerState {
    const room = this.requireRoom(code);
    return privatePlayerState(room, this.requirePlayer(room, playerId));
  }

  startRoom(code: string, playerId: string, token: string): void {
    const room = this.requireAuthedRoom(code, playerId, token);
    this.assertHost(room, playerId);
    if (room.phase !== "lobby") throw new Error("游戏已经开始。");
    assertPlayerCount(room.targetPlayerCount);
    if (room.players.length !== room.targetPlayerCount) throw new Error(`需要 ${room.targetPlayerCount} 名玩家才能开始。`);
    if (room.players.some((player) => !player.connected)) throw new Error("所有玩家在线后才能开始。");
    if (room.players.some((player) => !player.isHost && !player.ready)) throw new Error("所有队员准备后才能开始。");

    this.clearPrivateLobbyExpiry(room.code);
    const roles = room.tableRules ? shuffle([...room.tableRules.roles],this.random) : buildRoles(room.players.length, this.random);
    room.players.forEach((player, index) => {
      player.role = roles[index];
      if(room.tableRules)player.lobbyOfflineSince=null;
      player.servantVariant = player.role === "servant" ? crypto.randomInt(2) === 0 ? "male" : "female" : null;
    });
    this.resetGameProgress(room);
    room.leaderIndex = crypto.randomInt(room.players.length);
    room.phase = "reveal";
    room.phaseId = `phase_${randomBytes(16).toString("hex")}`;
    if (room.tableRules) {
      // Settled again at the table: a stale page cannot bring in a contradiction.
      room.tableRules.house = settleHouse({ roles: room.tableRules.roles }, room.tableRules.house).active;
      room.house = room.tableRules.house;
      this.nightEngine.begin(room, this.random);
    } else {
      this.startPhaseTimer(room, "reveal", "身份揭晓", this.timing.revealDurationMs ?? ROLE_REVEAL_DURATION_MS);
    }
  }

  /** The bartender's opening night: look at your card, bow, and answer when called. */
  nightAct(code: string, playerId: string, token: string, action: "peek" | "bow" | "rise" | "lower"): boolean {
    const room = this.requireAuthedRoom(code, playerId, token);
    if (!room.tableRules || room.phase !== "reveal" || !room.night) throw new Error("现在没有在入夜仪式中。");
    if (!["peek", "bow", "rise", "lower"].includes(action)) throw new Error("动作无效。");
    const { accepted, changed } = this.nightEngine.act(room, playerId, action);
    if (!accepted) throw new Error(action === "peek" ? "先把牌翻开看一眼。" : action === "bow" ? "要先翻开牌看过，才能低头。" : "现在不能这么做。");
    // Like other player commands, the transaction publishes once after saving.
    // Only autonomous clock transitions notify from the night engine.
    return changed;
  }

  kickPlayer(code: string, hostId: string, token: string, targetId: string): RemovedPlayer {
    const room = this.requireAuthedRoom(code, hostId, token);
    this.assertHost(room, hostId);
    if (room.phase !== "lobby") throw new Error("只能在大厅踢人。");
    if (targetId === hostId) throw new Error("不能踢出房主。");

    const index = room.players.findIndex((player) => player.id === targetId);
    if (index < 0) throw new Error("玩家不存在。");
    const removed = this.releaseLobbySeat(room, index);
    room.players.forEach((player, position) => {
      player.position = position;
    });
    if(room.tableRules)this.schedulePrivateLobbyExpiry(room);
    return { id: removed.id, name: removed.name };
  }

  dissolveRoom(code: string, hostId: string, token: string): RemovedPlayer[] {
    const room = this.requireAuthedRoom(code, hostId, token, true);
    this.assertHost(room, hostId);
    this.clearPrivateLobbyExpiry(room.code);
    const players = room.players.map((player) => ({ id: player.id, name: player.name }));
    this.nightEngine.cancel(room);
    this.recovery.cancel(room);
    room.players.forEach(player => this.playerToRoom.delete(player.id));
    this.clearTimer(room);
    this.clearAISimulation(room);
    this.rooms.delete(room.code);
    return players;
  }

  restartRoom(code: string, playerId: string, token: string): void {
    const room = this.requireAuthedRoom(code, playerId, token);
    this.assertHost(room, playerId);
    // A host can also reset during the short pause before the assassin is revealed.
    if (!room.victoryCredited && lockedEvilWin(room) && room.phase !== "result") this.tallyMatch(room, "evil");
    this.clearTimer(room);
    this.clearAISimulation(room);
    if (room.night) this.nightEngine.cancel(room);
    const enteringLobby=room.phase!=="lobby";
    room.phase = "lobby";
    const now=Date.now();
    room.phaseId = `phase_${randomBytes(16).toString("hex")}`;
    room.players.forEach((player, position) => {
      player.position = position;
      player.role = null;
      player.servantVariant = null;
      player.ready = player.isAI;
      if(room.tableRules)player.lobbyOfflineSince=player.connected?null:(enteringLobby?now:player.lobbyOfflineSince??now);
    });
    this.resetGameProgress(room);
    room.saloon?.clearCups();
    if(room.tableRules)this.schedulePrivateLobbyExpiry(room);
  }

  private resetGameProgress(room: RoomInternal): void {
    room.leaderIndex = 0;
    room.questIndex = 0;
    room.rejectCount = 0;
    room.score = { success: 0, fail: 0 };
    room.proposal = [];
    room.votes.clear();
    room.missionVotes.clear();
    room.history = [];
    room.winner = null;
    room.winnerReason = "";
    room.winnerDetails = undefined;
    room.victoryCredited = undefined;
    room.completedAt = null;
    room.speechOrder = [];
    room.speechIndex = 0;
    room.speechNextLeaderIndex = null;
    room.gun = null;
    room.kin = undefined;
  }

  private validateTeam(room: RoomInternal, playerId: string, team: string[], questIndex: number | undefined, partial: boolean) {
    if (room.phase !== "team") throw new Error("当前不是组队阶段。");
    if (room.players[room.leaderIndex]?.id !== playerId) throw new Error("只有当前领队可以提交队伍。");
    const selectedQuestIndex = resolveQuestIndex({
      requestedIndex: questIndex,
      currentIndex: room.questIndex,
      playerCount: room.players.length,
      history: room.history,
    });
    if(room.tableRules && !room.tableRules.anyQuest && selectedQuestIndex!==nextOpenQuestIndex(room.history,room.questIndex)) throw new Error("经典规则须顺序执行任务。");
    const expectedSize = room.tableRules?.sizes[selectedQuestIndex] ?? getTeamSize(room.players.length, selectedQuestIndex);
    const unique = [...new Set(team)];
    if (unique.length !== team.length || (partial ? unique.length > expectedSize : unique.length !== expectedSize)) throw new Error(`本轮需要选择 ${expectedSize} 名队员。`);
    unique.forEach((id) => {
      const candidate = this.requirePlayer(room, id);
      if (!room.tableRules && !candidate.connected) throw new Error("不能选择已断线玩家。");
    });
    return { selectedQuestIndex, unique };
  }

  // The adapter authenticates the live socket. Only the real proposal advances play.
  previewTeam(room: RoomInternal, playerId: string, draft: TeamDraft): void {
    if (room.phaseId !== draft.phaseId) throw new Error("组队轮次已更新。");
    const team = draft.seats.map(seat => {
      const player = room.players[seat];
      if (!player) throw new Error("座位无效。");
      return player.id;
    });
    this.validateTeam(room, playerId, team, draft.questIndex, true);
    room.teamDraft = draft;
  }

  proposeTeam(code: string, playerId: string, token: string, team: string[], questIndex?: number): void {
    const room = this.requireAuthedRoom(code, playerId, token);
    const { selectedQuestIndex, unique } = this.validateTeam(room, playerId, team, questIndex, false);
    room.questIndex = selectedQuestIndex;
    room.proposal = unique;
    room.votes.clear();
    if (room.tableRules?force(room.tableRules,room.rejectCount):isForcedLaunch(room.rejectCount, room.players.length)) {
      room.history.push(forcedProposalHistory({ questIndex: room.questIndex, leaderId: playerId, team: room.proposal }));
      this.startMission(room);
      return;
    }
    room.phase = "vote";
    if(room.tableRules?.leaderYes!==false) room.votes.set(playerId, true);
    this.startPhaseTimer(room, "vote", "车队投票", VOTE_TIMER_MS);
    this.resolveOfflinePlayerActions(room);
  }

  withdrawTeam(code: string, playerId: string, token: string): void {
    const room = this.requireAuthedRoom(code, playerId, token);
    if (room.players[room.leaderIndex]?.id !== playerId) throw new GameError("NOT_AUTHORIZED", "只有当前队长可以撤销车队。");
    if (!canWithdrawProposal(room)) throw new Error("当前车队已无法撤销。");

    // A forced launch has a provisional history entry even before the first card.
    if (room.phase === "mission") room.history.pop();
    const seats = room.proposal.map(id => room.players.findIndex(p => p.id === id))
      .filter(i => room.tableRules || room.players[i].connected);
    room.proposal = [];
    room.votes.clear();
    this.startTeamPhase(room);
    room.teamDraft = { phaseId: room.phaseId, questIndex: room.questIndex, seats };
  }

  submitVote(code: string, playerId: string, token: string, approved: boolean): void {
    if (typeof approved !== "boolean") throw new Error("投票选项无效。");
    const room = this.requireAuthedRoom(code, playerId, token);
    if (room.phase !== "vote") throw new Error("当前不是公投阶段。");
    if (room.tableRules?.leaderYes!==false && room.players[room.leaderIndex]?.id === playerId) throw new Error("队长已自动投赞成票，不能修改。");
    if (room.votes.has(playerId)) throw new Error("你已经投过票。");

    room.votes.set(playerId, approved);
    this.resolveVoteIfComplete(room);
  }

  private resolveVoteIfComplete(room: RoomInternal): void {
    const leaderId = room.players[room.leaderIndex]?.id;
    const decision = evaluateProposalVote({
      playerCount: room.players.length,
      questIndex: room.questIndex,
      leaderId,
      team: room.proposal,
      votes: room.votes,tiePass:room.tableRules?.tiePass,
    });
    if (!decision) return;

    if (decision.accepted) {
      room.history.push(decision.history);
      this.startMission(room);
      return;
    }

    this.rejectProposal(room, decision);
  }

  private startMission(room: RoomInternal): void {
    room.missionVotes.clear();
    room.phase = "mission";
    this.startPhaseTimer(room, "mission", "任务投票", MISSION_TIMER_MS);
    this.resolveOfflinePlayerActions(room);
  }

  private rejectProposal(room: RoomInternal, decision: ProposalVoteDecision): void {
    room.history.push(decision.history);
    room.rejectCount += 1;
    room.proposal = [];
    room.votes.clear();
    this.clearTimer(room);
    this.clearAISimulation(room);
    room.phase = "proposalResult";
    this.startPhaseTimer(room, "proposalResult", "发车结果", this.timing.proposalResultDurationMs ?? PROPOSAL_REJECTION_DURATION_MS);
  }

  submitMission(code: string, playerId: string, token: string, failed: boolean): void {
    if (typeof failed !== "boolean") throw new Error("任务选项无效。");
    const room = this.requireAuthedRoom(code, playerId, token);
    const player = this.requirePlayer(room, playerId);
    if (room.phase !== "mission") throw new Error("当前不是任务阶段。");
    if (!room.proposal.includes(playerId)) throw new Error("只有任务队员可以提交任务牌。");
    if (room.missionVotes.has(playerId)) throw new Error("你已经提交过任务牌。");
    if (failed && (!player.role || ROLE_DEFS[player.role].side !== "evil")) throw new Error("正方玩家不能提交失败牌。");

    room.missionVotes.set(playerId, failed);
    this.resolveMissionIfComplete(room);
  }

  private resolveMissionIfComplete(room: RoomInternal): void {
    const leaderId = room.players[room.leaderIndex]?.id;
    const decision = evaluateMission({
      playerCount: room.players.length,
      questIndex: room.questIndex,
      leaderId,
      team: room.proposal,
      missionVotes: room.missionVotes,requiredFails:room.tableRules?.fails[room.questIndex],
    });
    if (!decision) return;

    if (room.tableRules) {
      // Rebuild from the tally alone. Neither seat order nor submission order
      // is part of the shuffle, and all views and reconnects reuse this draw.
      const cards = Array.from({ length: decision.history.team.length },
        (_, i) => i < decision.fails ? "fail" as const : "success" as const);
      decision.history.cards = shuffle(cards, this.random);
    }
    if (decision.questFailed) room.score.fail += 1;
    else room.score.success += 1;
    room.history.push(decision.history);

    room.proposal = [];
    room.votes.clear();
    room.missionVotes.clear();
    this.clearTimer(room);
    room.rejectCount = 0;
    room.phase = "missionResult";
    const duration = room.tableRules ? missionResultDuration(decision.history.team.length) : MISSION_RESULT_DURATION_MS;
    this.startPhaseTimer(room, "missionResult", "任务结果", this.timing.resultDurationMs ?? duration);
  }

  chooseAssassinTarget(code: string, playerId: string, token: string, targetId: string): void {
    const room = this.requireAuthedRoom(code, playerId, token);
    const assassin = this.requirePlayer(room, playerId);
    const target = this.requirePlayer(room, targetId);
    if (!assassinationOpen(room)) throw new Error(room.tableRules ? "左轮还没掏出来。" : "当前不是刺客阶段。");
    if (assassin.role !== "assassin") throw new Error("只有刺客可以选择目标。");
    if (targetId === playerId) throw new Error("刺客不能选择自己。");
    // Before disclosure, rejecting a hidden ally would reveal their side for free.
    if (room.phase === "assassin" && target.role && ROLE_DEFS[target.role].side === "evil") throw new Error("不能刺杀已亮明身份的藏锋者。");
    if (room.tableRules && room.night) throw new Error("入夜仪式还没结束。");
    this.finishAssassination(room, target);
  }

  /** The assassin has decided: the revolver comes out of the drawer, early or at the finale. */
  drawGun(code: string, playerId: string, token: string): void {
    const room = this.requireAuthedRoom(code, playerId, token);
    const player = this.requirePlayer(room, playerId);
    if (!room.tableRules) throw new Error("这里没有左轮。");
    if (player.role !== "assassin") throw new Error("只有刺客有枪。");
    if (room.phase === "lobby" || room.phase === "result") throw new Error("现在不能掏枪。");
    if (room.phase === "reveal" || room.night) throw new Error("入夜仪式结束后才能掏枪。");
    if (room.gun) throw new Error("枪已经在你手里了。");
    if (lockedEvilWin(room)) throw new Error("胜负已定，不必再开这一枪。");
    if (room.phase !== "assassin") {
      if (!room.house?.includes("quickDraw")) throw new Error("本桌没有开启「随时掏枪」，请等到终局。");
      if (!player.connected) throw new Error("玩家不在线。");
    }
    this.clearTimer(room);
    this.clearAISimulation(room);
    room.gun = { holder: playerId, early: room.phase !== "assassin" };
    room.phase = "assassin";
    this.startPhaseTimer(room, "assassin", room.gun.early ? "刺客掏出了左轮" : "藏锋者讨论与刺杀", ASSASSINATION_DURATION_MS);
  }

  private startFinale(room: RoomInternal): void {
    const assassin = room.players.find(player => player.role === "assassin");
    if (!assassin) {
      const win = lockedEvilWin(room);
      if (win) this.finishEvilWin(room, win);
      else this.endGame(room, "good", "三个任务成功，正方获胜。", { kind: "missionSuccess" });
      return;
    }
    this.clearAISimulation(room);
    room.phase = "assassin";
    // Only reveal changes to each side's score once the evil seats are public.
    // At a private table the host can restart without waiting for this last shot.
    if (lockedEvilWin(room) && !room.victoryCredited) {
      this.tallyMatch(room, "evil");
      room.victoryCredited = true;
    }
    if (room.tableRules) room.gun = { holder: assassin.id, early: false };
    this.startPhaseTimer(room, "assassin", "藏锋者讨论与刺杀", ASSASSINATION_DURATION_MS);
  }

  private finishEvilWin(room: RoomInternal, kind: "missionFailure" | "vetoLoss", target?: PlayerInternal): void {
    const reason = kind === "missionFailure" ? "三个任务失败，反方获胜。" : "连续提案被否决，反方获胜。";
    this.endGame(room, "evil", reason, { kind, ...(target ? { targetPlayerId: target.id } : {}) });
  }

  private finishAssassination(room: RoomInternal, target: PlayerInternal | "assassinLeft" | "assassinTimeout"): void {
    const win = lockedEvilWin(room);
    const early = !!room.gun?.early;
    if (win) {
      this.finishEvilWin(room, win, typeof target === "string" ? undefined : target);
    } else if (typeof target !== "string" && early && target.role !== "merlin") {
      // A revolver fired too soon jams: the shot takes the assassin, not the target.
      const shooter = room.players.find(player => player.id === room.gun?.holder) ?? room.players.find(player => player.role === "assassin");
      this.endGame(room, "good", `左轮炸膛，刺客${shooter ? ` ${shooter.name} ` : ""}倒在了自己的枪下。${target.name} 安然无恙。`, { kind: "assassinMiss", targetPlayerId: target.id, shooterId: shooter?.id });
    } else if (typeof target !== "string" && early) {
      this.endGame(room, "evil", `枪响。${target.name} 应声倒下——梅林死了。`, { kind: "assassinHit", targetPlayerId: target.id, shooterId: room.gun?.holder });
    } else if (target === "assassinLeft") {
      this.endGame(room, "good", "刺客已离开房间，放弃刺杀，正方获胜。", { kind: target });
    } else if (target === "assassinTimeout") {
      this.endGame(room, "good", "刺客未在规定时间内选择目标，正方获胜。", { kind: target });
    } else if (target.role === "merlin") {
      this.endGame(room, "evil", `刺客命中 ${target.name}，梅林阵亡。`, { kind: "assassinHit", targetPlayerId: target.id, shooterId: room.gun?.holder });
    } else {
      this.endGame(room, "good", `刺客选择了 ${target.name}，梅林安全。`, { kind: "assassinMiss", targetPlayerId: target.id, shooterId: room.gun?.holder });
    }
  }

  private createPlayer(name: string, isHost: boolean, isAI: boolean, position: number, avatar: Avatar = DEFAULT_AVATAR): PlayerInternal {
    const safeName = this.normalizePlayerName(name);
    return {
      id: randomId("p"),
      sessionToken: randomId("s"),
      name: safeName,
      avatar,
      isHost,
      isAI,
      connected: true,
      position,
      ready: isAI,
      role: null,
      servantVariant: null,
    };
  }

  private normalizePlayerName(name: string): string {
    const safeName = name.trim().slice(0, 16);
    if (!safeName) throw new Error("请输入你的名字。");
    return safeName;
  }

  private clearPrivateLobbyExpiry(code:string):void {
    const timer=this.privateLobbyTimers.get(code);
    if(timer){clearTimeout(timer);this.privateLobbyTimers.delete(code);}
  }

  private schedulePrivateLobbyExpiry(room:RoomInternal):void {
    // Ignore callbacks from a previous table instance with the same fixed code.
    if(this.rooms.get(room.code)!==room)return;
    this.clearPrivateLobbyExpiry(room.code);
    if(this.storageFailed||!room.tableRules||room.phase!=="lobby"||room.recovery)return;
    const deadlines=room.players.filter(p=>!p.connected&&p.lobbyOfflineSince!=null)
      .map(p=>p.lobbyOfflineSince!+PRIVATE_LOBBY_OFFLINE_MS);
    if(!deadlines.length)return;
    const timer=setTimeout(()=>{
      if(this.privateLobbyTimers.get(room.code)!==timer)return;
      this.privateLobbyTimers.delete(room.code);
      this.expirePrivateLobbySeats(room);
    },Math.max(0,Math.min(...deadlines)-Date.now()));
    timer.unref?.();this.privateLobbyTimers.set(room.code,timer);
  }

  private expirePrivateLobbySeats(room:RoomInternal):boolean {
    if(this.rooms.get(room.code)!==room||this.storageFailed||!room.tableRules||room.phase!=="lobby"||room.recovery)return false;
    const now=Date.now();
    const expired=room.players.filter(p=>!p.connected&&p.lobbyOfflineSince!=null&&now-p.lobbyOfflineSince>=PRIVATE_LOBBY_OFFLINE_MS);
    for(const p of expired)this.removeLobbyPlayer(room,p.id,true);
    this.schedulePrivateLobbyExpiry(room);
    if(expired.length)this.notifyRoomChanged(room.code);
    return expired.length>0;
  }

  private releaseLobbySeat(room: RoomInternal, index: number): PlayerInternal {
    const [player] = room.players.splice(index, 1);
    if (!player.isAI && player.record) {
      const scores = room.awayRecords ??= [];
      if (scores.length >= MAX_AWAY_RECORDS) scores.shift();
      scores.push({ name: player.name, record: { ...player.record } });
    }
    this.playerToRoom.delete(player.id);
    room.saloon?.drop(player.id);
    return player;
  }

  private removeLobbyPlayer(room: RoomInternal, playerId: string, automatic=false): string | null {
    const index = room.players.findIndex((candidate) => candidate.id === playerId);
    if (index < 0) return room.code;
    this.releaseLobbySeat(room, index);

    // AI seats cannot host, so a lobby without any human player is closed.
    if (!room.players.some((candidate) => !candidate.isAI)) {
      if(automatic&&this.fixedTable&&room.tableRules){
        // The automatic timeout frees every seat, not the private table's saved per-size settings.
        for (const bot of room.players) {
          this.playerToRoom.delete(bot.id);
          room.saloon?.drop(bot.id);
        }
        room.players = [];
        room.hostId="";room.leaderIndex=0;room.idleSince=null;return room.code;
      }
      this.clearPrivateLobbyExpiry(room.code);
      this.recovery.cancel(room);
      this.clearTimer(room);
      this.clearAISimulation(room);
      this.rooms.delete(room.code);
      room.players.forEach((candidate) => this.playerToRoom.delete(candidate.id));
      return null;
    }

    if (room.hostId === playerId) {
      const clockwise = room.players.map((_, offset) => room.players[(index + offset) % room.players.length]);
      const online = automatic || this.limits.tavernRooms ? clockwise.find(p => p.connected && !p.isAI) : undefined;
      const nextHost = online ?? clockwise.find(p => !p.isAI)!;
      nextHost.isHost = true;
      room.hostId = nextHost.id;
    }
    room.players.forEach((candidate, position) => {
      candidate.position = position;
    });
    this.trackIdleRoom(room);
    return room.code;
  }

  private requireRoom(code: string): RoomInternal {
    this.assertHealthy();
    const room = this.rooms.get(code.toUpperCase());
    if (!room) throw new GameError("ROOM_NOT_FOUND", "房间不存在。");
    return room;
  }

  private requirePlayer(room: RoomInternal, playerId: string): PlayerInternal {
    const player = room.players.find((candidate) => candidate.id === playerId);
    if (!player) throw new GameError("PLAYER_NOT_FOUND", "玩家不存在。");
    return player;
  }

  private requireAuthedRoom(code: string, playerId: string, token: string, allowRecovery = false): RoomInternal {
    const room = this.requireRoom(code);
    const player = this.requirePlayer(room, playerId);
    this.assertToken(player, token);
    if (room.recovery && !allowRecovery) throw new GameError("ROOM_RECOVERING", "对局正在恢复连接，请稍候。");
    return room;
  }

  private assertToken(player: PlayerInternal, token: string): void {
    if (player.sessionToken !== token) throw new GameError("SESSION_INVALID", "会话已失效，请重新加入。");
  }

  private assertHost(room: RoomInternal, playerId: string): void {
    if (room.hostId !== playerId) throw new GameError("NOT_AUTHORIZED", "只有房主可以执行此操作。");
  }

  private normalizePlayerCount(count: number): number {
    const normalized = Number(count);
    if (!Number.isInteger(normalized)) throw new Error("阿瓦隆需要 5 到 10 名玩家。");
    assertPlayerCount(normalized);
    return normalized;
  }

  private advanceLeader(room: RoomInternal): void {
    room.leaderIndex = room.tableRules?(room.leaderIndex+1)%room.players.length:findNextLeaderIndex(room.players, room.leaderIndex);
  }

  private tallyMatch(room: RoomInternal, winner: Winner, bonusOnly = false): void {
    for (const player of room.players) {
      if (!player.role) continue;
      const won = ROLE_DEFS[player.role].side === winner;
      if (!won && bonusOnly) continue;
      const tally = player.record ??= { wins: 0, losses: 0 };
      if (won) tally.wins++;
      else tally.losses++;
      if (!player.isAI) {
        (room.pendingScores ??= []).push({ name: player.name, avatar: player.avatar, wins: won ? 1 : 0, losses: won ? 0 : 1 });
      }
    }
  }

  private endGame(room: RoomInternal, winner: Winner, reason: string, details: WinnerDetails): void {
    if (room.phase === "result") return;
    if (!room.victoryCredited) this.tallyMatch(room, winner);
    room.victoryCredited = undefined;
    if ((details.kind === "missionFailure" || details.kind === "vetoLoss") &&
        room.players.some(player => player.id === details.targetPlayerId && player.role === "merlin")) {
      this.tallyMatch(room, "evil", true);
    }
    this.recovery.cancel(room);
    this.clearTimer(room);
    this.clearAISimulation(room);
    if (room.night) this.nightEngine.cancel(room);
    room.winner = winner;
    room.winnerReason = reason;
    room.winnerDetails = details;
    room.phase = "result";
    room.players.forEach(player => { if (!player.isHost) player.ready = player.isAI; });
    room.phaseId = `phase_${randomBytes(16).toString("hex")}`;
    room.completedAt = Date.now();
  }

  private startPhaseTimer(room: RoomInternal, kind: RoomTimerInternal["kind"], label: string, durationMs: number, speakerId?: string, remainingMs = durationMs): void {
    this.clearTimer(room);
    room.teamDraft = undefined;
    room.phaseId = `phase_${randomBytes(16).toString("hex")}`;
    if(room.tableRules && kind!=="assassin" && ["team","vote","mission"].includes(kind)){
      if(!room.tableRules.seconds)return;
      const fresh=remainingMs===durationMs;durationMs=room.tableRules.seconds*1000;remainingMs=fresh?durationMs:Math.min(remainingMs,durationMs);
    }
    const deadline = Date.now() + Math.max(0, remainingMs);
    const timeout = setTimeout(() => {
      this.handleTimerExpired(room.code, kind, deadline);
    }, Math.max(0, remainingMs));
    timeout.unref?.();

    room.timer = {
      kind,
      label,
      deadline,
      durationMs,
      speakerId,
      timeout,
    };
  }

  private clearTimer(room: RoomInternal): void {
    if (!room.timer) return;
    clearTimeout(room.timer.timeout);
    room.timer = null;
  }

  private handleTimerExpired(code: string, kind: TimerKind, deadline: number): void {
    const room = this.getRoom(code);
    if (!room || room.timer?.kind !== kind || room.timer.deadline !== deadline) return;

    if(room.tableRules && ["team","vote","mission","assassin"].includes(kind)){this.clearTimer(room);this.notifyRoomChanged(code);return;}
    if (kind === "reveal" && room.phase === "reveal") {
      if (room.night) { this.clearTimer(room); return; } // the opening night owns its own clock
      this.startTeamPhase(room);
      this.notifyRoomChanged(room.code);
      return;
    }
    if (kind === "team" && room.phase === "team") {
      this.advanceLeader(room);
      this.startTeamPhase(room);
      this.notifyRoomChanged(room.code);
      return;
    }
    if (kind === "proposalResult" && room.phase === "proposalResult") {
      if (lockedEvilWin(room)) this.startFinale(room);
      else {
        this.advanceLeader(room);
        this.startTeamPhase(room);
      }
      this.notifyRoomChanged(room.code);
      return;
    }
    if (kind === "missionResult" && room.phase === "missionResult") {
      if (lockedEvilWin(room) || room.score.success >= 3) {
        this.startFinale(room);
      } else {
        if(room.tableRules){this.advanceLeader(room);room.questIndex=nextOpenQuestIndex(room.history,room.questIndex);this.startTeamPhase(room);}
        else this.startSpeechPhase(room, findNextLeaderIndex(room.players, room.leaderIndex));
      }
      this.notifyRoomChanged(room.code);
      return;
    }

    if (kind === "vote" && room.phase === "vote") {
      const leaderId = room.players[room.leaderIndex]?.id;
      for (const player of room.players) {
        if (player.id === leaderId || room.votes.has(player.id)) continue;
        room.votes.set(player.id, true);
      }
      this.resolveVoteIfComplete(room);
      this.notifyRoomChanged(room.code);
      return;
    }

    if (kind === "mission" && room.phase === "mission") {
      for (const playerId of room.proposal) {
        if (!room.missionVotes.has(playerId)) room.missionVotes.set(playerId, false);
      }
      this.resolveMissionIfComplete(room);
      this.notifyRoomChanged(room.code);
      return;
    }

    if (kind === "speech" && room.phase === "speech") {
      this.advanceSpeech(room);
      this.notifyRoomChanged(room.code);
      return;
    }

    if (kind === "assassin" && room.phase === "assassin") {
      const assassin = room.players.find(player => player.role === "assassin" && player.isAI && player.connected);
      if (assassin) {
        const target = npcTarget(publicRoomState(room), this.random);
        this.chooseAssassinTarget(code, assassin.id, assassin.sessionToken, target);
      } else {
        this.finishAssassination(room, "assassinTimeout");
      }
      this.notifyRoomChanged(room.code);
    }
  }

  private startSpeechPhase(room: RoomInternal, nextLeaderIndex: number): void {
    this.clearAISimulation(room);
    room.leaderIndex = nextLeaderIndex;
    room.speechOrder = buildSpeechOrder(room.players, nextLeaderIndex);

    room.speechIndex = 0;
    room.speechNextLeaderIndex = nextLeaderIndex;
    room.phase = "speech";
    if (room.speechOrder.length === 0) {
      this.startPhaseTimer(room, "speech", "讨论时间", 3_000);
      return;
    }
    this.startCurrentSpeechTimer(room);
  }

  private startCurrentSpeechTimer(room: RoomInternal): void {
    this.clearAISimulation(room);
    const speakerId = room.speechOrder[room.speechIndex];
    if (!speakerId) {
      this.finishSpeechPhase(room);
      return;
    }
    const speakerName = room.players.find((player) => player.id === speakerId)?.name ?? "玩家";
    this.startPhaseTimer(room, "speech", `${speakerName} 发言`, SPEECH_TIMER_MS, speakerId);
  }

  private advanceSpeech(room: RoomInternal): void {
    room.speechIndex += 1;
    if (room.speechIndex >= room.speechOrder.length) {
      this.finishSpeechPhase(room);
      return;
    }
    this.startCurrentSpeechTimer(room);
  }

  endSpeech(code: string, playerId: string, token: string): void {
    const room = this.requireAuthedRoom(code, playerId, token);
    if (room.phase !== "speech") throw new Error("当前不在发言阶段。");
    const currentSpeakerId = room.speechOrder[room.speechIndex];
    if (currentSpeakerId !== playerId) throw new Error("现在不是你的发言时间。");
    this.advanceSpeech(room);
  }

  private finishSpeechPhase(room: RoomInternal): void {
    this.clearTimer(room);
    this.clearAISimulation(room);
    if (room.speechNextLeaderIndex !== null) {
      const nextLeader = room.players[room.speechNextLeaderIndex];
      room.leaderIndex = nextLeader?.connected ? room.speechNextLeaderIndex : findNextLeaderIndex(room.players, room.speechNextLeaderIndex);
    }
    room.speechOrder = [];
    room.speechIndex = 0;
    room.speechNextLeaderIndex = null;
    if (room.history.at(-1)?.type === "mission") room.questIndex = nextOpenQuestIndex(room.history, room.questIndex);
    this.startTeamPhase(room);
  }

  private startTeamPhase(room: RoomInternal): void {
    this.clearAISimulation(room);
    room.phase = "team";
    this.startPhaseTimer(room, "team", "队长组队", TEAM_SELECTION_DURATION_MS);
    this.resolveOfflinePlayerActions(room);
  }

  private resolveOfflinePlayerActions(room: RoomInternal): void {
    // Players may have disconnected before this phase started.
    for (const player of room.players.filter((candidate) => !candidate.connected)) {
      this.resolveDisconnectedAction(room, player);
    }
  }

  private resolveDisconnectedAction(room: RoomInternal, player: PlayerInternal): void {
    if(room.tableRules){
      if (room.phase === "result") this.maybeRoundOver(room);
      return;
    }
    if (room.phase === "team" && room.teamDraft) {
      room.teamDraft.seats = room.teamDraft.seats.filter(i => room.players[i].connected);
    }
    if (room.phase === "team" && room.players[room.leaderIndex]?.id === player.id) {
      room.proposal = [];
      room.votes.clear();
      this.advanceLeader(room);
      this.startPhaseTimer(room, "team", "队长组队", TEAM_SELECTION_DURATION_MS);
      return;
    }

    if (room.phase === "vote" && !room.votes.has(player.id)) {
      if (room.players[room.leaderIndex]?.id !== player.id) room.votes.set(player.id, true);
      this.resolveVoteIfComplete(room);
      return;
    }

    if (room.phase === "mission" && room.proposal.includes(player.id) && !room.missionVotes.has(player.id)) {
      room.missionVotes.set(player.id, false);
      this.resolveMissionIfComplete(room);
      return;
    }

    if (room.phase === "speech") {
      const currentSpeakerId = room.speechOrder[room.speechIndex];
      const removedIndex = room.speechOrder.indexOf(player.id);
      room.speechOrder = room.speechOrder.filter((playerId) => playerId !== player.id);
      if (removedIndex >= 0 && removedIndex < room.speechIndex) room.speechIndex -= 1;
      if (currentSpeakerId === player.id) {
        this.startCurrentSpeechTimer(room);
      } else if (room.speechIndex >= room.speechOrder.length) {
        this.finishSpeechPhase(room);
      }
    }
  }

  private notifyRoomChanged(code: string): void {
    this.markChanged(code);
    try { this.onRoomChanged?.(code); }
    catch (error) { if (!this.storageFailed) throw error; }
    this.simulateAI(code);
  }

  private clearAISimulation(room: RoomInternal): void {
    clearRoomAI(room);
  }

  simulateAI(code: string): void {
    if (this.storageFailed || this.getRoom(code)?.recovery) return;
    scheduleRoomAI(code, {
      npcBallotDelayMs: this.timing.npcBallotDelayMs,
      random: this.random,
      getRoom: value => this.getRoom(value),
      proposeTeam: (...args) => this.proposeTeam(...args),
      submitVote: (...args) => this.submitVote(...args),
      submitMission: (...args) => this.submitMission(...args),
      endSpeech: (...args) => this.endSpeech(...args),
      nightAct: (...args) => this.nightAct(...args),
      shoot: (...args) => this.chooseAssassinTarget(...args),
      notifyRoomChanged: value => this.notifyRoomChanged(value),
    });
  }

  private uniqueRoomCode(): string {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const code = randomBytes(4).toString("hex").slice(0, this.limits.codeLength ?? 5).toUpperCase();
      if (code !== TABLE_CODE && !this.rooms.has(code) && !this.inactiveCodes.has(code)) return code;
    }
    throw new Error("无法创建房间，请重试。");
  }

}

function randomId(prefix: string): string {
  return `${prefix}_${randomBytes(12).toString("hex")}`;
}
