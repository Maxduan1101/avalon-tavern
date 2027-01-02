import { savedNight } from "../nightEngine";
import { AVATARS, avatarForSeat, normalizeAvatar } from "../../shared/tavern";
import { lockedEvilWin } from "../../shared/game";
import { profileSchema } from "../../shared/tableProfile";
import { houseSchema } from "../../shared/houseRules";
import { NIGHT_STEPS } from "../../shared/night";
import { KICKS } from "../../shared/drinks";
import { RoomSaloon } from "../saloon";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { MAX_AWAY_RECORDS, type RoomInternal, type RoomTimerInternal } from "../roomTypes";

const id = z.string().regex(/^p_[a-f0-9]{24}$/);
const stamp = z.number().int().nonnegative();
const tally = z.strictObject({ wins: stamp, losses: stamp });
const drinkEffects = z.strictObject({
  kinds: z.array(z.enum(KICKS)).min(1).max(KICKS.length).refine(kinds => new Set(kinds).size === kinds.length),
  grade: z.literal([1, 2, 3, 4, 5]),
});
const role = z.enum(["merlin", "percival", "servant", "assassin", "morgana", "mordred", "oberon", "minion"]);
const timer = z.strictObject({
  kind: z.enum(["reveal", "team", "vote", "proposalResult", "mission", "missionResult", "speech", "assassin"]),
  label: z.string().max(128), deadline: stamp, durationMs: z.number().int().min(1).max(120000), speakerId: id.optional(),
});
const history = z.strictObject({
  type: z.enum(["vote", "mission"]), quest: z.number().int().min(1).max(5), leader: id.optional(),
  team: z.array(id).min(1).max(10), approvals: z.number().int().min(0).max(10).optional(),
  rejections: z.number().int().min(0).max(10).optional(),
  voteDetails: z.array(z.strictObject({ playerId: id, approved: z.boolean() })).max(10).optional(),
  forced: z.boolean().optional(), fails: z.number().int().min(0).max(10).optional(), result: z.enum(["success", "fail"]).optional(),
  cards: z.array(z.enum(["success", "fail"])).min(1).max(10).optional(),
}).refine(entry => !entry.cards || (entry.type === "mission" && entry.cards.length === entry.team.length &&
  entry.cards.filter(card => card === "fail").length === entry.fails), "Invalid mission card tally.");
const night = z.strictObject({
  plan: z.array(z.enum(NIGHT_STEPS)).min(3).max(NIGHT_STEPS.length), index: z.number().int().min(0).max(NIGHT_STEPS.length - 1),
  done: z.array(id).max(10), raised: z.array(id).max(10), restless: z.array(id).max(10),
  gone: z.array(id).max(10).optional(),
  kin: z.record(id, z.array(id).max(10)),
  lowerIn: stamp.max(60000).nullable(), remaining: stamp.max(60000), frozen: z.boolean(),
});
export const roomSnapshotSchema = z.strictObject({
  tableRules: profileSchema.optional(), profiles: z.record(z.string().regex(/^(5|6|7|8|9|10)$/),profileSchema).optional(),
  // Added after the first private-table saves; older snapshots simply lack them.
  house: houseSchema.optional(),
  gun: z.strictObject({ holder: id, early: z.boolean() }).nullable().optional(),
  night: night.optional(),
  kin: z.record(id, z.array(id).max(10)).optional(),
  version: z.literal(2), phaseId: z.string().regex(/^phase_[a-f0-9]{32}$/), revision: z.number().int().nonnegative().default(0), instanceId: z.string().regex(/^[a-f0-9]{32}$/).optional(), code: z.string().regex(/^[A-F0-9]{5,8}$/), hostId: z.union([id,z.literal("")]),
  phase: z.enum(["lobby", "reveal", "team", "vote", "proposalResult", "mission", "missionResult", "speech", "assassin", "result"]),
  targetPlayerCount: z.number().int().min(5).max(10),
  awayRecords: z.array(z.strictObject({ name: z.string().min(1).max(16), record: tally })).max(MAX_AWAY_RECORDS).optional(),
  drinkEffects: z.record(id, drinkEffects).optional(),
  players: z.array(z.strictObject({
    id, sessionToken: z.string().regex(/^s_[a-f0-9]{24}$/), name: z.string().min(1).max(16),
    avatar: z.preprocess(normalizeAvatar, z.enum(AVATARS)).optional(),
    record: tally.optional(),
    lobbyOfflineSince: stamp.nullable().optional(),
    isHost: z.boolean(), isAI: z.boolean(), connected: z.boolean(), ready: z.boolean(), position: z.number().int().min(0).max(9),
    role: role.nullable(), servantVariant: z.enum(["male", "female"]).nullable(),
  })).max(10),
  leaderIndex: z.number().int().min(0).max(9), questIndex: z.number().int().min(0).max(4), rejectCount: z.number().int().min(0).max(10),
  score: z.strictObject({ success: z.number().int().min(0).max(3), fail: z.number().int().min(0).max(3) }),
  proposal: z.array(id).max(10), votes: z.array(z.tuple([id, z.boolean()])).max(10), missionVotes: z.array(z.tuple([id, z.boolean()])).max(10),
  history: z.array(history).max(60), winner: z.enum(["good", "evil"]).nullable(), winnerReason: z.string().max(256),
  victoryCredited: z.literal(true).optional(),
  winnerDetails: z.strictObject({ kind: z.enum(["missionFailure", "assassinHit", "assassinMiss", "assassinTimeout", "assassinLeft","vetoLoss","missionSuccess"]), targetPlayerId: id.optional(), shooterId: id.optional() }).optional(),
  timer: timer.nullable(), speechOrder: z.array(id).max(10), speechIndex: z.number().int().min(0).max(10),
  speechNextLeaderIndex: z.number().int().min(0).max(9).nullable(), idleSince: stamp.nullable(), completedAt: stamp.nullable(),
  origin: z.string().max(128).nullable(),
  recovery: z.strictObject({ deadline: stamp, remainingMs: stamp.max(120000), timer: timer.nullable(), expectedPlayerIds: z.array(id).max(10) }).optional(),
}).superRefine((room, ctx) => {
  const ids = new Set(room.players.map(player => player.id));
  if (room.drinkEffects && Object.keys(room.drinkEffects).some(key => !ids.has(key))) {
    ctx.addIssue({ code: "custom", message: "Invalid drink effect owner." });
  }
  if (room.victoryCredited && (room.phase !== "assassin" || !lockedEvilWin(room) || room.players.some(p => !p.record))) {
    ctx.addIssue({ code: "custom", message: "Invalid post-victory score." });
  }
  if (!room.players.length) {
    // Only an automatically vacated private lobby can keep its settings without seats or a host.
    if(!room.tableRules||room.phase!=="lobby"||room.hostId!==""||room.recovery||room.timer||
       room.leaderIndex!==0||room.questIndex!==0||room.rejectCount!==0||room.proposal.length||
       room.votes.length||room.missionVotes.length||room.history.length||room.winner||room.score.success||
       room.score.fail||room.speechOrder.length||room.speechIndex!==0||room.speechNextLeaderIndex!==null||
       room.idleSince!==null||room.completedAt!==null)
      ctx.addIssue({code:"custom",message:"Invalid empty private lobby."});
    return;
  }
  const references = [room.hostId, ...room.proposal, ...room.speechOrder, ...room.votes.map(vote => vote[0]), ...room.missionVotes.map(vote => vote[0]), ...(room.recovery?.expectedPlayerIds ?? [])];
  if (ids.size !== room.players.length || references.some(value => !ids.has(value)) || room.leaderIndex >= room.players.length || room.players.length > room.targetPlayerCount) {
    ctx.addIssue({ code: "custom", message: "Invalid room membership." });
  }
  if (room.players.filter(player => player.isHost).length !== 1 || !room.players.some(player => player.isHost && player.id === room.hostId)) {
    ctx.addIssue({ code: "custom", message: "Invalid room host." });
  }
  if (new Set(room.proposal).size !== room.proposal.length || new Set(room.votes.map(vote => vote[0])).size !== room.votes.length || new Set(room.missionVotes.map(vote => vote[0])).size !== room.missionVotes.length) {
    ctx.addIssue({ code: "custom", message: "Duplicate room actions." });
  }
  if (room.phase !== "lobby" && (room.players.length !== room.targetPlayerCount || room.players.some(player => player.role === null))) {
    ctx.addIssue({ code: "custom", message: "Incomplete role allocation." });
  }
  if (room.night && (room.phase !== "reveal" || !room.tableRules || !room.night.plan[room.night.index] ||
      Object.keys(room.night.kin).some(key => !ids.has(key)) || Object.values(room.night.kin).some(list => list.some(value => !ids.has(value))) ||
      [...room.night.done, ...room.night.raised, ...room.night.restless].some(value => !ids.has(value)) ||
      new Set(room.night.gone ?? []).size !== (room.night.gone ?? []).length || (room.night.gone ?? []).some(value => !ids.has(value)))) {
    ctx.addIssue({ code: "custom", message: "Invalid opening night." });
  }
  if (room.gun && (!room.tableRules || !ids.has(room.gun.holder))) ctx.addIssue({ code: "custom", message: "Invalid revolver." });
  if (!["lobby", "result"].includes(room.phase) && !room.night && !(room.tableRules && ["team","vote","mission","assassin"].includes(room.phase)) && !room.timer && !room.recovery?.timer) {
    ctx.addIssue({ code: "custom", message: "Missing phase timer." });
  }
  const activeTimer = room.recovery?.timer ?? room.timer;
  // Only dawn has an opening timer. Manual confirmations are stored in the night.
  if ((activeTimer && activeTimer.kind !== room.phase && !room.night) || room.players.some((player, index) => player.position !== index)) {
    ctx.addIssue({ code: "custom", message: "Invalid room phase or positions." });
  }
});

export type RoomSnapshot = z.infer<typeof roomSnapshotSchema>;
export type SavedTimer = Omit<RoomTimerInternal, "timeout">;

export function parseRoomSnapshot(value: unknown): RoomSnapshot {
  if (value && typeof value === "object" && "version" in value && value.version === 1) {
    if ("phaseId" in value) throw new Error("Invalid legacy snapshot.");
    return roomSnapshotSchema.parse({ ...value, version: 2, phaseId: `phase_${randomBytes(16).toString("hex")}` });
  }
  return roomSnapshotSchema.parse(value);
}

function savedTimer(value: RoomTimerInternal | null | undefined): SavedTimer | null {
  if (!value) return null;
  const { timeout: _timeout, ...data } = value;
  return data;
}

export function snapshotRoom(room: RoomInternal, origin: string | null): RoomSnapshot {
  const drinkEffects = room.saloon?.savedEffects();
  return {
    ...(drinkEffects ? { drinkEffects } : {}),
    ...(room.tableRules?{tableRules:structuredClone(room.tableRules),profiles:structuredClone(room.profiles??{})}:{}),
    ...(room.house?{house:[...room.house]}:{}),
    ...(room.gun!==undefined?{gun:room.gun?{...room.gun}:null}:{}),
    ...(room.night?{night:savedNight(room)}:{}),
    ...(room.kin?{kin:Object.fromEntries(Object.entries(room.kin).map(([key, list]) => [key, [...list]]))}:{}),
    ...(room.winnerDetails?{winnerDetails:{...room.winnerDetails}}:{}),
    ...(room.victoryCredited ? { victoryCredited: true } : {}),
    version: 2, phaseId: room.phaseId, revision: room.revision, instanceId: room.instanceId ?? room.phaseId.slice("phase_".length), code: room.code, hostId: room.hostId, phase: room.phase, targetPlayerCount: room.targetPlayerCount,
    ...(room.awayRecords?.length ? { awayRecords: structuredClone(room.awayRecords) } : {}),
    players: structuredClone(room.players), leaderIndex: room.leaderIndex, questIndex: room.questIndex,
    rejectCount: room.rejectCount, score: { ...room.score }, proposal: [...room.proposal], votes: [...room.votes],
    missionVotes: [...room.missionVotes], history: structuredClone(room.history), winner: room.winner, winnerReason: room.winnerReason,
    timer: savedTimer(room.timer), speechOrder: [...room.speechOrder], speechIndex: room.speechIndex,
    speechNextLeaderIndex: room.speechNextLeaderIndex, idleSince: room.idleSince, completedAt: room.completedAt, origin,
    ...(room.recovery ? { recovery: { deadline: room.recovery.deadline, remainingMs: room.recovery.remainingMs, timer: room.recovery.timer, expectedPlayerIds: [...room.recovery.expectedPlayerIds] } } : {}),
  };
}

export function roomFromSnapshot(snapshot: RoomSnapshot, localUrls: string[]): RoomInternal {
  // `night` is stored in its saved form; RoomManager restores the live engine state.
  const { version: _version, origin: _origin, recovery: _recovery, timer: _timer, night: _night, drinkEffects, ...state } = structuredClone(snapshot);
  // Assign a stable appearance to seats from pre-avatar saves.
  const players = state.players.map(player => ({ ...player, avatar: player.avatar ?? avatarForSeat(player.position) }));
  return { ...state, players, ...(drinkEffects ? { saloon: new RoomSaloon(drinkEffects) } : {}),
    instanceId: snapshot.instanceId ?? snapshot.phaseId.slice("phase_".length), localUrls, votes: new Map(snapshot.votes), missionVotes: new Map(snapshot.missionVotes), timer: null };
}
