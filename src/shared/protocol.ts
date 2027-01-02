// Version 4 clients cannot render the new animal avatar IDs. Reload them on reconnect.
export const PROTOCOL_VERSION = 5;
export const COMMAND_TTL_MS = 10 * 60_000;
export const COMMAND_EVENTS = [
  "room:create", "room:join", "room:addAI", "room:setPlayerCount", "player:setReady", "player:avatar",
  "room:start", "player:kick", "room:dissolve", "room:restart", "room:leave",
  "night:act", "team:propose", "team:withdraw", "vote:submit", "mission:submit", "gun:draw", "assassin:choose", "speech:end",
] as const;
export type CommandEvent = typeof COMMAND_EVENTS[number];
const commands = new Set<string>(COMMAND_EVENTS);
const unscoped = new Set<string>(["room:create", "room:join", "room:leave", "room:dissolve"]);
export const isCommand = (event: string): event is CommandEvent => commands.has(event);
export const needsPhase = (event: string): boolean => isCommand(event) && !unscoped.has(event);

export interface CommandMeta {
  requestId: string;
  issuedAt: number;
  phaseId?: string;
}

import type { ErrorCode } from "./errors";

export interface GameAck {
  ok: boolean;
  error?: string;
  code?: ErrorCode | string;
  roomCode?: string;
  playerId?: string;
  sessionToken?: string;
}

export interface ClockReply {
  ok: boolean;
  protocolVersion: number;
  revision?: number;
  serverReceivedAt: number;
  serverSentAt: number;
}

export interface CommandStatusReply extends GameAck { result?: GameAck | null }
