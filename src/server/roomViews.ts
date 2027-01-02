import { lockedEvilWin, ROLE_DEFS, getRequiredFails, getRoleKnowledge, getRoleKnowledgeInfo, getTeamSize, type PrivatePlayerState, type PublicRoomState, type RoleKey } from "../shared/game";
import { assassinationOpen, canWithdrawProposal } from "./domain/roomRules";
import { notesRevealed, privateNight, publicNight } from "./nightEngine";
import { emptyScene } from "./saloon";
import type { PlayerInternal, RoomInternal } from "./roomTypes";

export function publicRoomState(room: RoomInternal): PublicRoomState {
    const recovery = room.recovery;
    const revealedRoles =
      room.phase === "result" || room.phase === "assassin"
        ? room.players
            .filter((player): player is PlayerInternal & { role: RoleKey } => Boolean(player.role))
            .filter(player => room.phase === "result" || ROLE_DEFS[player.role].side === "evil")
            .map((player) => ({
              playerId: player.id,
              role: player.role,
              roleName: ROLE_DEFS[player.role].name,
              side: ROLE_DEFS[player.role].side,
              servantVariant: player.servantVariant,
            }))
        : [];
    const playerCount = room.players.length;
    const hasGame = room.phase !== "lobby";

    return {
      phaseId: room.phaseId,
      revision: room.revision,
      ...(room.instanceId ? { instanceId: room.instanceId } : {}),
      ...(recovery ? { recovery: { deadline: recovery.deadline, connected: recovery.expectedPlayerIds.filter(id => room.players.some(player => player.id === id && player.connected)).length, expected: recovery.expectedPlayerIds.length } } : {}),
      ...(room.tableRules?{tableRules:structuredClone(room.tableRules)}:{}),
      ...(room.tableRules?{house:[...(room.house??[])],night:publicNight(room),gun:room.gun?{...room.gun}:null}:{}),
      scene: room.saloon?.view() ?? emptyScene(),
      roomCode: room.code,
      phase: room.phase,
      players: room.players.map((player) => ({
        id: player.id,
        ...(player.record ? { record: { ...player.record } } : {}),
        name: player.name,
        avatar: player.avatar,
        ...(player.isAI ? { isAI: true } : {}),
        isHost: player.isHost,
        connected: player.connected,
        position: player.position,
        ready: player.ready,
      })),
      hostId: room.hostId,
      targetPlayerCount: room.targetPlayerCount,
      localUrls: room.localUrls.map((url) => `${url}?room=${room.code}`),
      leaderId: hasGame ? room.players[room.leaderIndex]?.id ?? null : null,
      questIndex: room.questIndex,
      teamSize: hasGame ? (room.tableRules?.sizes[room.questIndex] ?? getTeamSize(playerCount, room.questIndex)) : 0,
      requiredFails: hasGame ? (room.tableRules?.fails[room.questIndex] ?? getRequiredFails(playerCount, room.questIndex)) : 0,
      rejectCount: room.rejectCount,
      score: { ...room.score },
      proposal: [...room.proposal],
      voteSubmitted: [...room.votes.keys()],
      missionSubmitted: [...room.missionVotes.keys()],
      // 暗票：票数照常公布，谁投了什么既不进公共视图，也不留给中途加入的人翻看。
      history: room.house?.includes("secretBallot")
        ? room.history.map(entry => { if (!entry.voteDetails) return entry; const { voteDetails: _hidden, ...rest } = entry; return rest; })
        : [...room.history],
      winner: room.winner,
      winnerReason: room.winnerReason,
      ...(room.winnerDetails ? { winnerDetails: { ...room.winnerDetails } } : {}),
      revealedRoles,
      servantCounts: hasGame ? {
        male: room.players.filter(player => player.role === "servant" && player.servantVariant === "male").length,
        female: room.players.filter(player => player.role === "servant" && player.servantVariant === "female").length,
      } : null,
      speechOrder: [...room.speechOrder],
      timer: recovery ? { kind: "recovery", label: "等待玩家恢复连接", deadline: recovery.deadline, durationMs: 60000 } : room.timer
        ? {
            kind: room.timer.kind,
            label: room.timer.label,
            deadline: room.timer.deadline,
            durationMs: room.timer.durationMs,
            speakerId: room.timer.speakerId,
          }
        : null,
    };
  }

export function privatePlayerState(room: RoomInternal, player: PlayerInternal): PrivatePlayerState {
    const role = player.role;
    const roleDef = role ? ROLE_DEFS[role] : null;
    const gamePlayers = room.players.filter((candidate): candidate is PlayerInternal & { role: RoleKey } => Boolean(candidate.role));
    // After the opening night the table is on its own memory. A "notes" house rule
    // or the card on the table (which shows what was seen that night) are the only reminders.
    const table = !!room.tableRules;
    const night = table ? privateNight(room, player.id) : null;
    const kin = room.night?.kin ?? room.kin;
    // During the night itself, a "notes" card only carries what the night has already shown this player.
    // NPCs always attend their own call. Reconstruct only that seat's memory
    // after dawn (also after a restore), never another player's night sight.
    const remember = !table || night?.raised || room.phase === "result" ||
      (player.isAI && room.phase !== "reveal" && room.phase !== "lobby") ||
      (room.house?.includes("notes") && notesRevealed(room, player.id));
    const armed = !!room.gun && room.gun.holder === player.id;
    const canDraw = table && !room.recovery && role === "assassin" && !room.gun && player.connected && !!room.house?.includes("quickDraw") &&
      !["lobby", "result", "reveal", "assassin"].includes(room.phase) && !lockedEvilWin(room);

    return {
      playerId: player.id,
      role,
      roleName: roleDef?.name ?? null,
      side: roleDef?.side ?? null,
      servantVariant: player.servantVariant,
      roleText: roleDef?.text ?? "",
      ...(table ? { night, armed, canDraw } : {}),
      knowledge: role && remember ? getRoleKnowledge({ id: player.id, name: player.name, role }, gamePlayers, kin) : "",
      knowledgeInfo: role && remember ? getRoleKnowledgeInfo({ id: player.id, role }, gamePlayers, kin) : { kind: "none", playerIds: [] },
      canPropose: !room.recovery && room.phase === "team" && room.players[room.leaderIndex]?.id === player.id,
      canWithdraw: !room.recovery && room.players[room.leaderIndex]?.id === player.id && canWithdrawProposal(room),
      canVote: !room.recovery && room.phase === "vote" && (room.tableRules?.leaderYes===false || room.players[room.leaderIndex]?.id !== player.id) && !room.votes.has(player.id),
      canMission: !room.recovery && room.phase === "mission" && room.proposal.includes(player.id) && !room.missionVotes.has(player.id),
      canFailMission: !room.recovery && room.phase === "mission" && room.proposal.includes(player.id) && roleDef?.side === "evil",
      canAssassinate: !room.recovery && assassinationOpen(room) && role === "assassin",
    };
  }
