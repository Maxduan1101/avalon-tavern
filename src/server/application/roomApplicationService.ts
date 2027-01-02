import type { Avatar } from "../../shared/tavern";
import type { CommandTransaction } from "./contracts";
import type { RoomCommandPort } from "./roomPorts";
import type { SceneEcho, SceneOp } from "../../shared/saloon";
import type { JoinResult, RemovedPlayer, SessionSyncResult } from "../domain/roomContracts";

export interface RoomChangePublisher {
  publish(roomCode: string): void;
}

/**
 * Application orchestration for room commands.
 *
 * Socket handlers should translate transport payloads and deal with socket
 * bindings only. This service owns the common command choreography: invoke
 * the room use-case, mark the affected room for persistence, and schedule
 * post-commit AI work where the command can advance the game.
 */
export class RoomApplicationService {
  constructor(private readonly rooms: RoomCommandPort, private readonly changePublisher?: RoomChangePublisher) {}

  createRoom(name: string, targetPlayerCount: number | undefined, transaction: CommandTransaction, avatar?: Avatar): JoinResult {
    const result = this.rooms.createRoom(name, targetPlayerCount, avatar);
    transaction.markRoomChanged(result.roomCode);
    return result;
  }

  joinRoom(code: string, name: string, transaction: CommandTransaction, avatar?: Avatar): JoinResult {
    const result = this.rooms.joinRoom(code, name, avatar);
    transaction.markRoomChanged(result.roomCode);
    return result;
  }

  addAIPlayers(code: string, playerId: string, token: string, count: number, transaction: CommandTransaction): void {
    this.rooms.addAIPlayers(code, playerId, token, count);
    transaction.markRoomChanged(code);
  }

  setTargetPlayerCount(code: string, playerId: string, token: string, targetPlayerCount: number, transaction: CommandTransaction): void {
    this.rooms.setTargetPlayerCount(code, playerId, token, targetPlayerCount);
    transaction.markRoomChanged(code);
  }

  setPlayerAvatar(code: string, playerId: string, token: string, avatar: Avatar, transaction: CommandTransaction): void {
    this.rooms.setPlayerAvatar(code, playerId, token, avatar);
    transaction.markRoomChanged(code);
  }

  setPlayerReady(code: string, playerId: string, token: string, ready: boolean, transaction: CommandTransaction): void {
    this.rooms.setPlayerReady(code, playerId, token, ready);
    transaction.markRoomChanged(code);
  }

  startRoom(code: string, playerId: string, token: string, transaction: CommandTransaction): void {
    this.rooms.startRoom(code, playerId, token);
    this.markAndSimulate(code, transaction);
  }

  kickPlayer(code: string, playerId: string, token: string, targetId: string, transaction: CommandTransaction): RemovedPlayer {
    const removed = this.rooms.kickPlayer(code, playerId, token, targetId);
    transaction.markRoomChanged(code);
    return removed;
  }

  dissolveRoom(code: string, playerId: string, token: string, transaction: CommandTransaction): RemovedPlayer[] {
    const removed = this.rooms.dissolveRoom(code, playerId, token);
    transaction.markRoomChanged(code);
    return removed;
  }

  restartRoom(code: string, playerId: string, token: string, transaction: CommandTransaction): void {
    this.rooms.restartRoom(code, playerId, token);
    transaction.markRoomChanged(code);
  }

  leaveRoom(code: string, playerId: string, token: string, transaction: CommandTransaction): string | null {
    const changedRoomCode = this.rooms.leaveRoom(code, playerId, token);
    transaction.markRoomChanged(code);
    if (changedRoomCode) this.markAndSimulate(changedRoomCode, transaction);
    return changedRoomCode;
  }

  proposeTeam(code: string, playerId: string, token: string, team: string[], questIndex: number | undefined, transaction: CommandTransaction): void {
    this.rooms.proposeTeam(code, playerId, token, team, questIndex);
    this.markAndSimulate(code, transaction);
  }

  withdrawTeam(code: string, playerId: string, token: string, transaction: CommandTransaction): void {
    this.rooms.withdrawTeam(code, playerId, token);
    this.markAndSimulate(code, transaction);
  }

  submitVote(code: string, playerId: string, token: string, approved: boolean, transaction: CommandTransaction): void {
    this.rooms.submitVote(code, playerId, token, approved);
    this.markAndSimulate(code, transaction);
  }

  submitMission(code: string, playerId: string, token: string, failed: boolean, transaction: CommandTransaction): void {
    this.rooms.submitMission(code, playerId, token, failed);
    this.markAndSimulate(code, transaction);
  }

  nightAct(code: string, playerId: string, token: string, action: "peek" | "bow" | "rise" | "lower", transaction: CommandTransaction): void {
    this.rooms.nightAct(code, playerId, token, action);
    this.markAndSimulate(code, transaction);
  }

  /** A sip returns the cumulative effects so the scene handler can save changes before broadcast. */
  saloonAct(code: string, playerId: string, pos: { x: number; z: number } | undefined, op: SceneOp): SceneEcho {
    return this.rooms.saloonAct(code, playerId, pos, op);
  }

  drawGun(code: string, playerId: string, token: string, transaction: CommandTransaction): void {
    this.rooms.drawGun(code, playerId, token);
    transaction.markRoomChanged(code);
  }

  chooseAssassinTarget(code: string, playerId: string, token: string, targetId: string, transaction: CommandTransaction): void {
    this.rooms.chooseAssassinTarget(code, playerId, token, targetId);
    transaction.markRoomChanged(code);
  }

  endSpeech(code: string, playerId: string, token: string, transaction: CommandTransaction): void {
    this.rooms.endSpeech(code, playerId, token);
    this.markAndSimulate(code, transaction);
  }

  syncPlayerSession(code: string, playerId: string, token: string): SessionSyncResult {
    return this.rooms.syncPlayerSession(code, playerId, token);
  }

  validatePlayerSession(code: string, playerId: string, token: string): void {
    this.rooms.validatePlayerSession(code, playerId, token);
  }

  disconnectPlayer(playerId: string): string | null {
    return this.rooms.disconnectPlayer(playerId);
  }

  removeDisconnectedLobbyPlayer(playerId: string): string | null {
    return this.rooms.removeDisconnectedLobbyPlayer(playerId);
  }

  markChanged(code: string): void {
    this.rooms.markChanged(code);
  }

  simulateAI(code: string): void {
    this.rooms.simulateAI(code);
  }

  publishRoomState(code: string): void {
    this.changePublisher?.publish(code);
  }

  private markAndSimulate(code: string, transaction: CommandTransaction): void {
    transaction.markRoomChanged(code);
    transaction.afterCommit(() => this.rooms.simulateAI(code));
  }
}
