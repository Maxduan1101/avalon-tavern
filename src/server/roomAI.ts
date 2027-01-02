import { dealDuration, LIGHTS_MS } from "../shared/dealClock";
import { npcProposal, npcSabotage, npcTarget, npcVote } from "./domain/npcStrategy";
import { privatePlayerState, publicRoomState } from "./roomViews";
import type { PlayerInternal, RoomInternal } from "./roomTypes";

type NightAction = "peek" | "bow" | "rise" | "lower";
export interface RoomAIActions {
  npcBallotDelayMs?: number;
  random: () => number;
  getRoom: (code: string) => RoomInternal | null;
  proposeTeam: (code: string, playerId: string, token: string, team: string[], questIndex: number) => void;
  submitVote: (code: string, playerId: string, token: string, approved: boolean) => void;
  submitMission: (code: string, playerId: string, token: string, failed: boolean) => void;
  endSpeech: (code: string, playerId: string, token: string) => void;
  nightAct: (code: string, playerId: string, token: string, action: NightAction) => void;
  shoot: (code: string, playerId: string, token: string, targetId: string) => void;
  notifyRoomChanged: (code: string) => void;
}

export function clearRoomAI(room: RoomInternal): void {
  if (room.aiTimeout) clearTimeout(room.aiTimeout);
  room.aiTimeout = undefined;
  room.aiSimulating = false;
}

function nightAction(room: RoomInternal, bot: PlayerInternal): NightAction | null {
  const night = room.night;
  if (!night || night.frozen || night.gone.includes(bot.id)) return null;
  const step = night.plan[night.index];
  if (step === "peek" || step === "bow") return night.done.includes(bot.id) ? null : step;
  const call = privatePlayerState(room, bot).night;
  if (!call?.called) return null;
  if (call.raised) return "lower";
  return !night.looking && !call.waiting ? "rise" : null;
}

function pending(room: RoomInternal, bot: PlayerInternal) {
  if (!bot.isAI || !bot.connected) return false;
  switch (room.phase) {
    case "reveal": return !!nightAction(room, bot);
    case "team": return room.players[room.leaderIndex]?.id === bot.id;
    case "vote": return !room.votes.has(bot.id);
    case "mission": return room.proposal.includes(bot.id) && !room.missionVotes.has(bot.id);
    case "speech": return room.timer?.speakerId === bot.id;
    // The legacy speech game has a timed discussion, handled at its deadline.
    case "assassin": return !!room.tableRules && room.gun?.holder === bot.id;
    default: return false;
  }
}

function awake(room: RoomInternal) {
  return !room.recovery && (!room.tableRules || room.players.some(p => !p.isAI && p.connected));
}

function actionDelay(room: RoomInternal, ballotOverrideMs?: number) {
  const { phase } = room;
  if (phase === "speech") return 3000;
  if (phase === "assassin") return 4200;
  if (phase === "reveal") {
    // Let the host finish calling the role even when the entire group is automated.
    if (room.night?.looking) return room.night.plan[room.night.index] === "percival" ? 4800 : 3500;
    return 920;
  }
  if (!room.tableRules || (phase !== "vote" && phase !== "mission")) return 1500;
  if (ballotOverrideMs !== undefined) return ballotOverrideMs;
  if (phase === "vote") return 1500;

  // A single bot batch can end this phase, even with a human captain. Think
  // while the dealer walks, leaving a short beat after the last card lands.
  const seats = room.players.flatMap((player, i) => room.proposal.includes(player.id) ? [i] : []);
  const lights = room.history.at(-1)?.forced ? 0 : LIGHTS_MS;
  return lights + dealDuration(room.players.length, { seats }) + 200;
}

export function scheduleRoomAI(code: string, actions: RoomAIActions): void {
  const room = actions.getRoom(code);
  if (!room || room.aiSimulating || !awake(room) || !room.players.some(p => pending(room, p))) return;
  const { phaseId, phase } = room;
  const turn = room.night?.turn;
  const delay = actionDelay(room, actions.npcBallotDelayMs);
  room.aiSimulating = true;
  const timeout = setTimeout(() => {
    if (actions.getRoom(code) !== room || room.aiTimeout !== timeout) return;
    room.aiTimeout = undefined;
    room.aiSimulating = false;
    if (!awake(room)) return;
    if (room.phaseId !== phaseId || room.night?.turn !== turn) {
      scheduleRoomAI(code, actions);
      return;
    }
    // All simultaneous decisions use the same pre-turn public evidence. Only
    // one update is sent after the batch; no bot observes a peer's choice.
    const board = publicRoomState(room);
    let changed = false;
    try {
      for (const bot of room.players) {
        if (room.phaseId !== phaseId || room.night?.turn !== turn) break;
        if (!pending(room, bot)) continue;
        const me = privatePlayerState(room, bot);
        const auth = [code, bot.id, bot.sessionToken] as const;
        switch (phase) {
          case "reveal": actions.nightAct(...auth, nightAction(room, bot)!); break;
          case "team": {
            const { team, questIndex } = npcProposal(board, me, actions.random);
            if (!team.length) continue;
            actions.proposeTeam(...auth, team, questIndex);
            break;
          }
          case "vote": actions.submitVote(...auth, npcVote(board, me, actions.random)); break;
          case "mission": actions.submitMission(...auth, npcSabotage(board, me, actions.random)); break;
          case "assassin": actions.shoot(...auth, npcTarget(board, actions.random)); break;
          case "speech": actions.endSpeech(...auth); break;
          default: continue;
        }
        changed = true;
      }
    } catch (err) {
      console.error("AI simulation error:", err);
    } finally {
      if (changed) actions.notifyRoomChanged(code);
    }
  }, delay);
  room.aiTimeout = timeout;
  timeout.unref?.();
}
