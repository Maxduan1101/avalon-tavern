import { type Server, type Socket } from "socket.io";
import type { TableView, TeamDraft } from "../../shared/tableFrame";
import { along, decodeWalk, type WalkPacket, type WalkPlan } from "../../shared/walkPlan";
import { canFly } from "../../shared/parkour";
import { mustSit, seatSpot, toUnit, toWorld } from "../../shared/floorPlan";
import { buildFrame } from "./tableFrame";
import crypto, { createHash } from "node:crypto";
import { RoomManager, type RoomTimingOptions, type RoomLimits } from "../roomManager";
import { TokenBucket, protectGameEvents } from "../security";
import { VoiceService } from "../voice";
import type { IncomingMessage } from "node:http";
import type { RoomStore } from "../infrastructure/roomStore";
import { RoomPersistence } from "../infrastructure/roomPersistence";
import { PROTOCOL_VERSION, type CommandEvent, type GameAck } from "../../shared/protocol";
import { GameError } from "../../shared/errors";
import { headAllowed, type HeadPose, GESTURE_COOLDOWN_MS, type Avatar, type Gesture, type TableGesture, type TableMove } from "../../shared/tavern";
import type { SceneOp } from "../../shared/saloon";
import { CommandExecutor } from "../application/commandExecutor";
import type { CommandTransaction } from "../application/contracts";
import { RoomApplicationService } from "../application/roomApplicationService";

type AckPayload = GameAck;
type AuthedPayload = { roomCode: string; playerId: string; sessionToken: string };

export interface SocketRuntimeOptions {
  lobbyDisconnectGraceMs?: number;
  timing?: RoomTimingOptions;
  limits?: RoomLimits;
  address?: (req: IncomingMessage) => string;
  voice?: VoiceService;
  store?: RoomStore;
}

export interface SocketRuntime {
  rooms: RoomManager;
  publish: (roomCode: string) => void;
  close: () => Promise<void>;
  isHealthy: () => boolean;
}

export function attachSocketHandlers(io: Server, localUrls: string[], options: SocketRuntimeOptions = {}): SocketRuntime {
  const lastViews = new WeakMap<Socket, TableView>();
  const playerSockets = new Map<string, string>();
  const socketPlayers = new Map<string, string>();
  const lobbyDisconnectTimers = new Map<string, NodeJS.Timeout>();
  const lobbyDisconnectGraceMs = options.lobbyDisconnectGraceMs ?? 3000;
  const rooms = new RoomManager(localUrls, undefined, options.timing, options.limits);
  const roomService = new RoomApplicationService(rooms, { publish });
  rooms.setRoomChangeListener(roomCode => roomService.publishRoomState(roomCode));
  const origins = new Map<string, string>();
  const roomAttempts = new TokenBucket(30, 0.5);
  const eventTraffic = {
    global: new TokenBucket(1000, 300, 1), addresses: new TokenBucket(120, 40),
    moves: { global: new TokenBucket(2000, 1000, 1), addresses: new TokenBucket(180, 120) },
  };
  const gestures = new TokenBucket(1, 1000 / GESTURE_COOLDOWN_MS);
  const voice = options.voice ?? new VoiceService();
  const persistence = new RoomPersistence(rooms, origins, options.store);
  let closing = false;
  const commandExecutor = new CommandExecutor({
    isClosing: () => closing,
    assertHealthy: () => rooms.assertHealthy(),
    receipt: (owner, requestId) => persistence.receipt(owner, requestId),
    ensureCommandCapacity: owner => persistence.ensureCommandCapacity(owner),
    commit: (roomCodes, receipt) => persistence.commit(roomCodes, receipt),
    phaseId: roomCode => rooms.getRoom(roomCode)?.phaseId,
    markChanged: roomCode => roomService.markChanged(roomCode),
    publish,
  });
  const checkpointTimer = setInterval(() => persistence.checkpoint(), 1000);
  checkpointTimer.unref();
  const cleanupTimer = setInterval(() => {
    if (!persistence.healthy) return;
    try {
      for (const expired of rooms.cleanupExpiredRooms()) {
        persistence.save(expired.code);
        for (const playerId of expired.playerIds) notifyAndUnbindPlayer(playerId, expired.code, "room:dissolved", { message: "房间已超时关闭。" });
        voice.remove(expired.code);
        origins.delete(expired.code);
      }
      for (const code of origins.keys()) if (!rooms.getRoom(code)) { origins.delete(code); voice.remove(code); }
    } catch { if (persistence.healthy) console.error("Room cleanup failed."); }
  }, 60_000);
  cleanupTimer.unref();

  io.on("connection", (socket) => {
    const address = options.address?.(socket.request) ?? socket.handshake.address;
    protectGameEvents(socket, address, roomAttempts, eventTraffic);
    socket.data.lean = socket.handshake.auth?.lean === 1;
    socket.emit("server:hello", { protocolVersion: PROTOCOL_VERSION, lean: socket.data.lean });
    socket.on("clock:sync", (_payload: object, ack: (value: unknown) => void) => {
      const serverReceivedAt = Date.now();
      const room = socket.data.roomCode && rooms.getRoom(socket.data.roomCode);
      ack({ ok: true, protocolVersion: PROTOCOL_VERSION, serverReceivedAt, serverSentAt: Date.now(),
        ...(room && socket.data.lean ? { revision: room.revision } : {}) });
    });
    socket.on("command:status", (payload: { requestId: string; event: CommandEvent; sessionToken?: string }, ack: (value: unknown) => void) => {
      try {
        rooms.assertHealthy();
        const receipt = persistence.receipt(commandOwner(socket, payload.event, payload.sessionToken), payload.requestId);
        ack({ ok: true, result: receipt?.event === payload.event ? receipt.result : null });
      } catch { ack({ ok: false, error: "操作结果暂时无法核对，请稍后重试。" }); }
    });
    socket.on("room:create", (payload: { name: string; targetPlayerCount?: number; avatar?: Avatar }, ack: (result: AckPayload) => void) => {
      runCommand(socket, "room:create", payload, ack, transaction => {
        for (const code of origins.keys()) if (!rooms.getRoom(code)) origins.delete(code);
        if ([...origins.values()].filter(value => value === address).length >= 5) throw new Error("当前来源的活跃房间已达上限。");
        const result = roomService.createRoom(payload.name, payload.targetPlayerCount, transaction, payload.avatar);
        origins.set(result.roomCode, address);
        transaction.afterCommit(() => bindSocket(socket.id, result.roomCode, result.playerId));
        return result;
      });
    });

    socket.on("room:join", (payload: { roomCode: string; name: string; avatar?: Avatar }, ack: (result: AckPayload) => void) => {
      runCommand(socket, "room:join", payload, ack, transaction => {
        const result = roomService.joinRoom(payload.roomCode, payload.name, transaction, payload.avatar);
        transaction.afterCommit(() => bindSocket(socket.id, result.roomCode, result.playerId));
        return result;
      });
    });

    socket.on("room:addAI", (payload: AuthedPayload & { count: number }, ack: (result: AckPayload) => void) => {
      runCommand(socket, "room:addAI", payload, ack, transaction => {
        roomService.addAIPlayers(payload.roomCode, payload.playerId, payload.sessionToken, payload.count, transaction);
        return {};
      });
    });

    socket.on("room:setPlayerCount", (payload: AuthedPayload & { targetPlayerCount: number; tableRules?:import("../../shared/tableProfile").TableProfile }, ack: (result: AckPayload) => void) => {
      runCommand(socket, "room:setPlayerCount", payload, ack, transaction => {
        if(payload.tableRules){rooms.configureTable(payload.roomCode,payload.playerId,payload.sessionToken,payload.tableRules);transaction.markRoomChanged(payload.roomCode);return {};}
        roomService.setTargetPlayerCount(payload.roomCode, payload.playerId, payload.sessionToken, payload.targetPlayerCount, transaction);
        return {};
      });
    });

    socket.on("player:setReady", (payload: AuthedPayload & { ready: boolean }, ack: (result: AckPayload) => void) => {
      runCommand(socket, "player:setReady", payload, ack, transaction => {
        roomService.setPlayerReady(payload.roomCode, payload.playerId, payload.sessionToken, payload.ready, transaction);
        return {};
      });
    });

    socket.on("player:avatar", (payload: AuthedPayload & { avatar: Avatar }, ack: (result: AckPayload) => void) => {
      runCommand(socket, "player:avatar", payload, ack, transaction => {
        roomService.setPlayerAvatar(payload.roomCode, payload.playerId, payload.sessionToken, payload.avatar, transaction);
        return {};
      });
    });

    function validateLivePlayer({ roomCode, playerId, sessionToken }: AuthedPayload): void {
      if (playerSockets.get(playerId) !== socket.id || socket.data.roomCode !== roomCode) {
        throw new GameError("SESSION_INVALID", "请先恢复当前玩家会话。");
      }
      roomService.validatePlayerSession(roomCode, playerId, sessionToken);
    }

    // Compact events never take an identity or credential from the client.
    // A replaced socket loses its binding immediately, even if it stays open.
    function liveSeat() {
      const playerId = socketPlayers.get(socket.id);
      const roomCode = socket.data.roomCode as string;
      const room = roomCode && rooms.getRoom(roomCode);
      if (!room || !playerId || playerSockets.get(playerId) !== socket.id || room.recovery ||
          !room.players.some(player => player.id === playerId && player.connected)) {
        throw new GameError("SESSION_INVALID", "请先恢复当前玩家会话。");
      }
      return { playerId, roomCode, room };
    }

    // The ledger is read on demand, never sent with room frames or movement.
    socket.on("leaderboard:get", ({ page }: { page: number }, ack: (result: unknown) => void) => {
      runAck(ack, () => {
        liveSeat();
        return persistence.leaderboard(page);
      });
    });

    function gestureAtTable(roomCode: string, playerId: string, gesture: Gesture) {
      if (!gestures.take(playerId)) throw new GameError("RATE_LIMITED", "动作太快啦，稍等一下。");
      const event: TableGesture = { playerId, gesture };
      if (gesture === "dice") event.value = crypto.randomInt(1, 7);
      io.to(roomCode).emit("table:gesture", event);
      return {};
    }

    socket.on("player:gesture", (payload: AuthedPayload & { gesture: Gesture }, ack: (result: AckPayload) => void) => {
      runAck(ack, () => {
        validateLivePlayer(payload);
        return gestureAtTable(payload.roomCode, payload.playerId, payload.gesture);
      });
    });
    socket.on("g", ({ gesture }: { gesture: Gesture }, ack: (result: AckPayload) => void) => {
      runAck(ack, () => {
        const { roomCode, playerId } = liveSeat();
        return gestureAtTable(roomCode, playerId, gesture);
      });
    });

    // Broadcast just the accepted change, including to the player who made it.
    socket.on("s", (op: SceneOp, ack: (result: AckPayload) => void) => {
      runAck(ack, () => {
        const { roomCode, playerId, room } = liveSeat();
        const before = op.op === "sip" ? room.saloon?.effects(playerId) : undefined;
        const pos: { x: number; z: number; plan?: WalkPlan } | undefined = socket.data.pos;
        const current = pos?.plan ? toWorld(along(pos.plan, Date.now())) : pos;
        const echo = roomService.saloonAct(roomCode, playerId, current, op);
        if (echo.k === "sip" && (before?.grade !== echo.effects.grade || before.kinds.length !== echo.effects.kinds.length)) {
          persistence.save(roomCode);
        }
        io.to(roomCode).emit("table:scene", echo);
        return {};
      });
    });

    // Unreliable visual updates use the movement budget, never the vote budget.
    socket.on("h", (pose: HeadPose) => {
      runAck(undefined, () => {
        const { roomCode, playerId, room } = liveSeat();
        if (headAllowed(room.phase) && !socket.data.tableMove) {
          socket.to(roomCode).volatile.emit("table:head", { playerId, pose });
        }
        return {};
      });
    });

    socket.on("m", (packet: WalkPacket, ack?: (result: AckPayload) => void) => {
      runAck(ack, () => {
        const { playerId, roomCode, room } = liveSeat();
        const pose = decodeWalk(packet);
        const seat = room.players.findIndex(p => p.id === playerId);
        // During secret or decisive phases everyone stays in their chair; the server holds the line.
        if (mustSit(room.phase) && (!pose.seated || Math.hypot(pose.x - chair(room, seat).x, pose.y - chair(room, seat).y) > .004)) {
          const unit = chair(room, seat);
          socket.data.tableMove = undefined;
          socket.data.pos = toWorld({ x: unit.x, y: unit.y });
          // The mover gets the correction too, so a walk that was already underway stops at the chair.
          if (socket.data.lean) socket.emit("m", seat, seatPacket(unit));
          else socket.emit("table:move", { playerId, x: unit.x, y: unit.y, seated: true, jump: false });
          for (const id of io.sockets.adapter.rooms.get(roomCode) ?? []) {
            if (id === socket.id) continue;
            const peer = io.sockets.sockets.get(id);
            if (peer?.data.lean) peer.emit("m", seat, seatPacket(unit));
            else peer?.emit("table:move", { playerId, x: unit.x, y: unit.y, seated: true, jump: false });
          }
          return {};
        }
        if (pose.flying && !canFly(room.saloon?.effects(playerId))) {
          throw new GameError("INVALID_ACTION", "还不能飞行。");
        }
        const end = pose.route ?? pose;
        // Reach follows the walker. The route endpoint is only a prediction until arrival.
        socket.data.pos = pose.seated ? undefined : toWorld(pose);
        if (pose.route) socket.data.pos.plan = { origin: pose, target: pose.route, at: Date.now() };
        // Late joiners and legacy peers need only the final resting position.
        const resting: TableMove = { playerId, x: end.x, y: end.y, seated: pose.seated, jump: false };
        if (pose.flying) resting.flying = true;
        socket.data.tableMove = pose.seated ? undefined : resting;
        for (const id of io.sockets.adapter.rooms.get(roomCode) ?? []) {
          if (id === socket.id) continue;
          const peer = io.sockets.sockets.get(id);
          if (peer?.data.lean) peer.emit("m", seat, packet);
          else peer?.emit("table:move", { ...resting, jump: pose.jump });
        }
        return {};
      });
    });

    socket.on("player:move", (payload: AuthedPayload & TableMove, ack: (result: AckPayload) => void) => {
      runAck(ack, () => {
        validateLivePlayer(payload);
        const { roomCode, playerId, x, y, jump, seated } = payload;
        const room = rooms.getRoom(roomCode);
        if (room && mustSit(room.phase)) {
          const unit = chair(room, room.players.findIndex(p => p.id === playerId));
          const still: TableMove = { playerId, x: unit.x, y: unit.y, jump: false, seated: true };
          socket.data.tableMove = undefined;
          socket.data.pos = toWorld(unit);
          io.to(roomCode).emit("table:move", still);
          return {};
        }
        const move: TableMove = { playerId, x, y, jump, seated };
        socket.data.pos = seated ? undefined : toWorld({ x, y });
        socket.data.tableMove = seated ? undefined : { ...move, jump: false };
        io.to(roomCode).emit("table:move", move);
        return {};
      });
    });

    socket.on("room:rejoin", (payload: AuthedPayload, ack: (result: AckPayload) => void) => {
      runAck(ack, () => {
        const { result, connectedChanged } = roomService.syncPlayerSession(payload.roomCode, payload.playerId, payload.sessionToken);
        bindSocket(socket.id, result.roomCode, result.playerId);
        if (connectedChanged) {
          roomService.markChanged(result.roomCode);
          publish(result.roomCode);
        } else sendStateToSocket(socket.id, result.roomCode, result.playerId);
        return result;
      });
    });

    socket.on("room:sync", (payload: AuthedPayload, ack: (result: AckPayload) => void) => {
      runAck(ack, () => {
        const { result, connectedChanged } = roomService.syncPlayerSession(payload.roomCode, payload.playerId, payload.sessionToken);
        bindSocket(socket.id, result.roomCode, result.playerId);
        if (connectedChanged) {
          roomService.markChanged(result.roomCode);
          publish(result.roomCode);
        }
        else sendStateToSocket(socket.id, result.roomCode, result.playerId);
        return {};
      });
    });

    socket.on("room:start", (payload: AuthedPayload, ack: (result: AckPayload) => void) => {
      runCommand(socket, "room:start", payload, ack, transaction => {
        roomService.startRoom(payload.roomCode, payload.playerId, payload.sessionToken, transaction);
        return {};
      });
    });

    socket.on("player:kick", (payload: AuthedPayload & { targetId: string }, ack: (result: AckPayload) => void) => {
      runCommand(socket, "player:kick", payload, ack, transaction => {
        const removed = roomService.kickPlayer(payload.roomCode, payload.playerId, payload.sessionToken, payload.targetId, transaction);
        transaction.afterCommit(() => notifyAndUnbindPlayer(removed.id, payload.roomCode, "room:removed", { message: "你已被房主移出房间。" }));
        return {};
      });
    });

    socket.on("room:dissolve", (payload: AuthedPayload, ack: (result: AckPayload) => void) => {
      runCommand(socket, "room:dissolve", payload, ack, transaction => {
        const removedPlayers = roomService.dissolveRoom(payload.roomCode, payload.playerId, payload.sessionToken, transaction);
        origins.delete(payload.roomCode);
        transaction.afterCommit(() => {
          voice.remove(payload.roomCode);
          for (const player of removedPlayers) notifyAndUnbindPlayer(player.id, payload.roomCode, "room:dissolved", { message: "房主已解散房间。" });
        });
        return {};
      });
    });

    socket.on("room:restart", (payload: AuthedPayload, ack: (result: AckPayload) => void) => {
      runCommand(socket, "room:restart", payload, ack, transaction => {
        roomService.restartRoom(payload.roomCode, payload.playerId, payload.sessionToken, transaction);
        return {};
      });
    });

    socket.on("room:leave", (payload: AuthedPayload, ack: (result: AckPayload) => void) => {
      runCommand(socket, "room:leave", payload, ack, transaction => {
        roomService.leaveRoom(payload.roomCode, payload.playerId, payload.sessionToken, transaction);
        transaction.afterCommit(() => unbindSocket(socket.id, payload.playerId, payload.roomCode));
        return {};
      });
    });

    // Reliable, tiny rack updates. The captain already moved the piece locally.
    socket.on("team:draft", (draft: TeamDraft, ack: (result: AckPayload) => void) => {
      runAck(ack, () => {
        const { room, roomCode, playerId } = liveSeat();
        rooms.previewTeam(room, playerId, draft);
        socket.to(roomCode).emit("team:draft", draft);
        return {};
      });
    });

    socket.on("team:propose", (payload: AuthedPayload & { team: string[]; questIndex?: number }, ack: (result: AckPayload) => void) => {
      runCommand(socket, "team:propose", payload, ack, transaction => {
        roomService.proposeTeam(payload.roomCode, payload.playerId, payload.sessionToken, payload.team, payload.questIndex, transaction);
        return {};
      });
    });

    socket.on("team:withdraw", (payload: AuthedPayload, ack: (result: AckPayload) => void) => {
      runCommand(socket, "team:withdraw", payload, ack, transaction => {
        roomService.withdrawTeam(payload.roomCode, payload.playerId, payload.sessionToken, transaction);
        return {};
      });
    });

    socket.on("vote:submit", (payload: AuthedPayload & { approved: boolean }, ack: (result: AckPayload) => void) => {
      runCommand(socket, "vote:submit", payload, ack, transaction => {
        roomService.submitVote(payload.roomCode, payload.playerId, payload.sessionToken, payload.approved, transaction);
        return {};
      });
    });

    socket.on("mission:submit", (payload: AuthedPayload & { failed: boolean }, ack: (result: AckPayload) => void) => {
      runCommand(socket, "mission:submit", payload, ack, transaction => {
        roomService.submitMission(payload.roomCode, payload.playerId, payload.sessionToken, payload.failed, transaction);
        return {};
      });
    });

    socket.on("night:act", (payload: AuthedPayload & { action: "peek" | "bow" | "rise" | "lower" }, ack: (result: AckPayload) => void) => {
      runCommand(socket, "night:act", payload, ack, transaction => {
        roomService.nightAct(payload.roomCode, payload.playerId, payload.sessionToken, payload.action, transaction);
        return {};
      });
    });

    socket.on("gun:draw", (payload: AuthedPayload, ack: (result: AckPayload) => void) => {
      runCommand(socket, "gun:draw", payload, ack, transaction => {
        roomService.drawGun(payload.roomCode, payload.playerId, payload.sessionToken, transaction);
        return {};
      });
    });

    socket.on("assassin:choose", (payload: AuthedPayload & { targetId: string }, ack: (result: AckPayload) => void) => {
      runCommand(socket, "assassin:choose", payload, ack, transaction => {
        roomService.chooseAssassinTarget(payload.roomCode, payload.playerId, payload.sessionToken, payload.targetId, transaction);
        return {};
      });
    });

    socket.on("speech:end", (payload: AuthedPayload, ack: (result: AckPayload) => void) => {
      runCommand(socket, "speech:end", payload, ack, transaction => {
        roomService.endSpeech(payload.roomCode, payload.playerId, payload.sessionToken, transaction);
        return {};
      });
    });

    socket.on("voice:join", async (payload: AuthedPayload, ack: (result: unknown) => void) => {
      try {
        if (closing) throw new Error("服务正在重启，请稍后重连。");
        roomService.validatePlayerSession(payload.roomCode, payload.playerId, payload.sessionToken);
        const room = rooms.getRoom(payload.roomCode);
        if (!room) throw new Error("房间不存在。");
        const access = await voice.join(room, payload.playerId);
        if (socket.data.playerId !== payload.playerId || socket.data.roomCode !== payload.roomCode || rooms.getRoom(payload.roomCode) !== room || voice.policy(room, payload.playerId).epoch !== access.epoch) throw new Error("语音会话已更新，请重试。");
        ack({ ok: true, access });
      } catch (error) {
        ack({ ok: false, error: error instanceof Error ? error.message : "语音连接失败。" });
      }
    });

    socket.on("disconnect", () => {
      if (closing || !persistence.healthy) return;
      const playerId = socketPlayers.get(socket.id);
      if (!playerId) return;
      returnToSeat(socket);
      socketPlayers.delete(socket.id);
      if (playerSockets.get(playerId) === socket.id) {
        playerSockets.delete(playerId);
      }
      const roomCode = roomService.disconnectPlayer(playerId);
      if (roomCode) {
        try {
          roomService.markChanged(roomCode);
          publish(roomCode);
        } catch { return; }
        roomService.simulateAI(roomCode);
        scheduleLobbyDisconnectRemoval(playerId);
      }
    });
  });

  function returnToSeat(socket: Socket): void {
    socket.data.pos = undefined;
    const move: TableMove | undefined = socket.data.tableMove;
    if (!move) return;
    socket.data.tableMove = undefined;
    delete move.flying;
    io.to(socket.data.roomCode).emit("table:move", { ...move, seated: true });
  }

  /** Everyone who is not in their own chair is called back when a phase demands it. */
  function callEveryoneBack(roomCode: string): void {
    const room = rooms.getRoom(roomCode);
    if (!room || !mustSit(room.phase)) return;
    room.players.forEach((player, seat) => {
      const socketId = playerSockets.get(player.id);
      const peer = socketId ? io.sockets.sockets.get(socketId) : undefined;
      if (!peer) return;
      const unit = chair(room, seat);
      peer.data.pos = toWorld(unit);
      if (!peer.data.tableMove) return; // already resting at the table
      peer.data.tableMove = undefined;
      io.to(roomCode).emit("table:move", { playerId: player.id, x: unit.x, y: unit.y, seated: true, jump: false });
      for (const id of io.sockets.adapter.rooms.get(roomCode) ?? []) {
        if (id === socketId) continue;
        const other = io.sockets.sockets.get(id);
        if (other?.data.lean) other.emit("m", seat, seatPacket(unit));
      }
    });
  }

  function bindSocket(socketId: string, roomCode: string, playerId: string): void {
    const socket = io.sockets.sockets.get(socketId);
    if (!socket) return;
    clearLobbyDisconnectRemoval(playerId);
    lastViews.delete(socket);
    socket.data.draftPhaseId = undefined;

    const previousPlayerId = socketPlayers.get(socketId);
    const previousRoomCode = socket.data.roomCode as string | undefined;
    if (previousPlayerId && previousPlayerId !== playerId) {
      returnToSeat(socket);
      if (playerSockets.get(previousPlayerId) === socketId) {
        playerSockets.delete(previousPlayerId);
        const disconnectedRoom = roomService.disconnectPlayer(previousPlayerId);
        if (disconnectedRoom) {
          roomService.markChanged(disconnectedRoom);
          publish(disconnectedRoom);
          roomService.simulateAI(disconnectedRoom);
          scheduleLobbyDisconnectRemoval(previousPlayerId);
        }
      }
      socketPlayers.delete(socketId);
    }

    const previousSocketId = playerSockets.get(playerId);
    if (previousSocketId && previousSocketId !== socketId) {
      const previousSocket = io.sockets.sockets.get(previousSocketId);
      socketPlayers.delete(previousSocketId);
      if (previousSocket) {
        lastViews.delete(previousSocket);
        returnToSeat(previousSocket);
        const roomToLeave = previousSocket.data.roomCode as string | undefined;
        if (roomToLeave) previousSocket.leave(roomToLeave);
        previousSocket.data.roomCode = undefined;
        previousSocket.data.playerId = undefined;
      }
    }

    if (previousRoomCode && previousRoomCode !== roomCode) {
      socket.leave(previousRoomCode);
    }
    socket.join(roomCode);
    socket.data.roomCode = roomCode;
    socket.data.playerId = playerId;
    socketPlayers.set(socketId, playerId);
    playerSockets.set(playerId, socketId);
    // Send positions after the room roster, without putting motion into saved game state.
    if (previousPlayerId !== playerId) queueMicrotask(() => {
      if (playerSockets.get(playerId) !== socketId) return;
      const current = rooms.getRoom(roomCode);
      for (const player of current?.players ?? []) {
        const peerId = playerSockets.get(player.id);
        const move = peerId && io.sockets.sockets.get(peerId)?.data.tableMove;
        if (move && !mustSit(current!.phase)) socket.emit("table:move", move);
      }
    });
  }

  function unbindSocket(socketId: string, playerId: string, roomCode?: string): void {
    clearLobbyDisconnectRemoval(playerId);
    const socket = io.sockets.sockets.get(socketId);
    if (socket) { lastViews.delete(socket); returnToSeat(socket); }
    if (socket && roomCode) socket.leave(roomCode);
    if (playerSockets.get(playerId) === socketId) {
      playerSockets.delete(playerId);
    }
    if (socketPlayers.get(socketId) === playerId) {
      socketPlayers.delete(socketId);
    }
    if (socket) {
      socket.data.roomCode = undefined;
      socket.data.playerId = undefined;
    }
  }

  function notifyAndUnbindPlayer(playerId: string, roomCode: string, event: "room:removed" | "room:dissolved", payload: { message: string }): void {
    const socketId = playerSockets.get(playerId);
    if (!socketId) return;
    io.to(socketId).emit(event, payload);
    unbindSocket(socketId, playerId, roomCode);
  }

  function scheduleLobbyDisconnectRemoval(playerId: string): void {
    clearLobbyDisconnectRemoval(playerId);
    const originalRoomCode = rooms.roomCodeOf(playerId);
    const timer = setTimeout(() => {
      lobbyDisconnectTimers.delete(playerId);
      if (closing || !persistence.healthy || playerSockets.has(playerId)) return;
      const changedRoomCode = roomService.removeDisconnectedLobbyPlayer(playerId);
      try {
        if (changedRoomCode) roomService.markChanged(changedRoomCode);
        if (originalRoomCode) persistence.save(originalRoomCode);
        if (changedRoomCode) {
          publish(changedRoomCode);
        }
      } catch { return; }
    }, lobbyDisconnectGraceMs);
    lobbyDisconnectTimers.set(playerId, timer);
  }

  function clearLobbyDisconnectRemoval(playerId: string): void {
    const timer = lobbyDisconnectTimers.get(playerId);
    if (!timer) return;
    clearTimeout(timer);
    lobbyDisconnectTimers.delete(playerId);
  }

  function publish(roomCode: string): void {
    rooms.assertHealthy();
    persistence.save(roomCode);
    const room = rooms.getRoom(roomCode);
    if (!room) { voice.remove(roomCode); origins.delete(roomCode); return; }
    const voiceChanged = voice.update(room);
    if (mustSit(room.phase)) callEveryoneBack(roomCode);
    const publicView = rooms.getPublicState(roomCode);
    for (const player of room.players) {
      const socketId = playerSockets.get(player.id);
      if (socketId) sendStateToSocket(socketId, roomCode, player.id, publicView, voiceChanged);
    }
  }

  function runCommand(socket: Socket, event: CommandEvent, value: object, ack: (result: GameAck) => void, action: (transaction: CommandTransaction) => object): void {
    const payload = value as Record<string, unknown> & { requestId: string; issuedAt: number; phaseId?: string; roomCode?: string; playerId?: string };
    const result = commandExecutor.execute({
      event,
      payload,
      owner: commandOwner(socket, event, payload.sessionToken),
      boundSession: { roomCode: socket.data.roomCode as string | undefined, playerId: socket.data.playerId as string | undefined },
      onDuplicateEntry: saved => {
        if (!saved.roomCode || !saved.playerId || !saved.sessionToken) return;
        const room = rooms.getRoom(saved.roomCode);
        if (!room?.players.some(player => player.id === saved.playerId)) return;
        if (socket.data.playerId && socket.data.playerId !== saved.playerId) throw new Error("请先离开当前房间。");
        const { connectedChanged } = roomService.syncPlayerSession(saved.roomCode, saved.playerId, saved.sessionToken);
        bindSocket(socket.id, saved.roomCode, saved.playerId);
        if (connectedChanged) roomService.markChanged(saved.roomCode);
        publish(saved.roomCode);
      },
      action,
    });
    ack(result);
  }

  function sendStateToSocket(socketId: string, roomCode: string, playerId: string,
                             publicView = rooms.getPublicState(roomCode), sendVoice = true): void {
    rooms.assertHealthy();
    const room = rooms.getRoom(roomCode);
    const socket = io.sockets.sockets.get(socketId);
    if (!room || !socket || socket.data.roomCode !== roomCode || socket.data.playerId !== playerId) return;
    const personal = rooms.getPrivateState(roomCode, playerId);
    if (socket.data.lean) {
      const next = { room: publicView, personal };
      const frame = buildFrame(lastViews.get(socket), next);
      if (frame) socket.emit("room:frame", frame);
      lastViews.set(socket, next);
    } else {
      socket.emit("room:state", publicView);
      socket.emit("player:privateState", personal);
    }
    // The roster must arrive before the seat numbers, on sync/rejoin and withdrawal.
    if (room.phase === "team" && !room.recovery && socket.data.draftPhaseId !== room.phaseId) {
      socket.data.draftPhaseId = room.phaseId;
      if (room.teamDraft) socket.emit("team:draft", room.teamDraft);
    }
    if (sendVoice && !(options.limits?.privateTable && socket.data.lean)) {
      socket.emit("voice:policy", voice.policy(room, playerId));
    }
  }

  async function close(): Promise<void> {
    if (closing) return;
    closing = true;
    clearInterval(checkpointTimer);
    clearInterval(cleanupTimer);
    for (const timer of lobbyDisconnectTimers.values()) {
      clearTimeout(timer);
    }
    lobbyDisconnectTimers.clear();
    persistence.close();
    rooms.close();
    playerSockets.clear();
    socketPlayers.clear();
    origins.clear();
    await voice.close();
  }

  function runAck<T extends object>(ack: ((result: AckPayload & T) => void) | undefined, action: () => T): void {
    executeAck(ack, () => {
      if (closing) throw new Error("服务正在重启，请稍后重连。");
      rooms.assertHealthy();
      return action();
    });
  }

  return { rooms, publish, close, isHealthy: () => !closing && persistence.healthy };
}

/** Where a player's chair is, in floor units (for walk packets). */
function chair(room: { players: unknown[] }, seat: number) {
  const spot = seatSpot(Math.max(0, seat), Math.max(1, room.players.length));
  return toUnit(spot.x, spot.z);
}

function seatPacket(unit: { x: number; y: number }): WalkPacket {
  return [Math.round(unit.x * 1000), Math.round(unit.y * 1000), 2];
}

function commandOwner(socket: Socket, event: string, token: unknown): string {
  const entry = event === "room:create" || event === "room:join";
  return createHash("sha256").update(entry ? socket.request.headers.cookie ?? socket.id : String(token)).digest("hex");
}

function executeAck<T extends object>(ack: ((result: AckPayload & T) => void) | undefined, fn: () => T): void {
  const send = (result: AckPayload & T) => {
    if (typeof ack === "function") ack(result);
  };
  try {
    send({ ok: true, ...fn() });
  } catch (error) {
    const message = error instanceof Error ? error.message : "操作失败。";
    send({ ok: false, ...(error instanceof GameError ? { code: error.code } : {}), error: message } as AckPayload & T);
  }
}
