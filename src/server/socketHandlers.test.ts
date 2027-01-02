import { seal } from "./drinkBook";
import http from "node:http";
import crypto from "node:crypto";
import { Server } from "socket.io";
import { io as createClient, type Socket as ClientSocket } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BAR, toUnit } from "../shared/floorPlan";
import { FRONT_DOOR, MAIN_SWITCH } from "../shared/fixtures";
import type { PrivatePlayerState, PublicRoomState } from "../shared/game";
import { SCENE_COOLDOWN_MS } from "../shared/saloon";
import { restoreView, type TableFrame, type TableView } from "../shared/tableFrame";
import { encodeWalk } from "../shared/walkPlan";
import { attachSocketHandlers, type SocketRuntime } from "./socketHandlers";
import { commandPayload } from "../../tests/helpers/commands";

type Ack = { ok: boolean; error?: string; roomCode?: string; playerId?: string; sessionToken?: string };
type Auth = { roomCode: string; playerId: string; sessionToken: string };

let httpServer: http.Server;
let ioServer: Server;
let runtime: SocketRuntime;
let serverUrl: string;
let clients: ClientSocket[] = [];

beforeEach(async () => {
  vi.spyOn(crypto, "randomInt").mockImplementation(() => 0);
  httpServer = http.createServer();
  ioServer = new Server(httpServer, { cors: { origin: true } });
  runtime = attachSocketHandlers(ioServer, ["http://localhost:0"], { lobbyDisconnectGraceMs: 100, timing: { revealDurationMs: 20, resultDurationMs: 30, proposalResultDurationMs: 100 } });

  await new Promise<void>((resolve) => {
    httpServer.listen(0, "127.0.0.1", resolve);
  });
  const address = httpServer.address();
  if (!address || typeof address === "string") throw new Error("Test server did not expose a TCP port.");
  serverUrl = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  for (const client of clients) {
    client.disconnect();
  }
  clients = [];
  await runtime.close();
  vi.restoreAllMocks();
  await new Promise<void>((resolve) => {
    ioServer.close(() => resolve());
  });
});

describe("Tavern appearance and live actions", () => {
  it("only reads standings for a live seat and accepts no scores from clients", async () => {
    const player = await connectClient();
    expect(await emitAck(player, "leaderboard:get", { page: 0 })).toMatchObject({ ok: false });
    authFrom(await emitAck(player, "room:create", { name: "Guest" }));
    expect(await emitAck(player, "leaderboard:get", { page: -1 })).toMatchObject({ ok: false });
    expect(await emitAck(player, "leaderboard:get", { page: 0, wins: 3 })).toMatchObject({ ok: false });
    expect(await emitAck(player, "leaderboard:get", { page: 0 })).toEqual({ ok: true, entries: [], more: false });
  });

  it("defaults unspecified hosts and guests to penguin and broadcasts a switch to snowcat", async () => {
    const host = await connectClient(), guest = await connectClient();
    const states = trackRoomStates(host);
    const { roomCode } = authFrom(await emitAck(host, "room:create", { name: "Host" }));
    const peer = authFrom(await emitAck(guest, "room:join", { name: "Guest", roomCode }));
    const before = await states.waitFor(state => state.players.length === 2);
    expect(before.players.map(player => player.avatar)).toEqual(["penguin", "penguin"]);
    expect(await emitAck(guest, "player:avatar", { ...peer, avatar: "snowcat" })).toEqual({ ok: true });
    const after = await states.waitFor(state => state.players[1]?.avatar === "snowcat");
    expect(after.players.map(player => player.avatar)).toEqual(["penguin", "snowcat"]);
  });

  it("shares each player's chosen avatar and preserves readiness and phase on changes", async () => {
    const host = await connectClient(), guest = await connectClient();
    const states = trackRoomStates(host);
    const auth = authFrom(await emitAck(host, "room:create", { name: "Host", avatar: "ice" }));
    const peer = authFrom(await emitAck(guest, "room:join", { name: "Guest", roomCode: auth.roomCode, avatar: "kid" }));
    await emitAck(guest, "player:setReady", { ...peer, ready: true });
    const before = await states.waitFor(state => state.players[1]?.ready);
    expect(before.players.map(player => player.avatar)).toEqual(["ice", "kid"]);
    expect(await emitAck(host, "player:avatar", { ...peer, avatar: "moss" })).toMatchObject({ ok: false });
    expect(await emitAck(guest, "player:avatar", { ...peer, avatar: "invalid" })).toMatchObject({ ok: false });
    expect(await emitAck(guest, "player:avatar", { ...peer, avatar: "penguin" })).toEqual({ ok: true });
    const after = await states.waitFor(state => state.players[1]?.avatar === "penguin");
    expect(after.players[1].ready).toBe(true);
    expect(after.phaseId).toBe(before.phaseId);
    expect(after.players[0].avatar).toBe("ice");
  });

  it("keeps gestures and motion scoped to the table and the bound player, with independent rate limits", async () => {
    const host = await connectClient(), guest = await connectClient(), outsider = await connectClient();
    const auth = authFrom(await emitAck(host, "room:create", { name: "Host" }));
    await emitAck(guest, "room:join", { name: "Guest", roomCode: auth.roomCode });
    await emitAck(outsider, "room:create", { name: "Other table" });
    const before = runtime.rooms.getPublicState(auth.roomCode);
    const events = [host, guest, outsider].map(socket => {
      const received: unknown[] = [];
      socket.on("table:gesture", value => received.push(value));
      socket.on("table:move", value => received.push(value));
      return received;
    });
    const pose = { x: 0.25, y: 0.9, jump: true, seated: false };
    for (const [event, payload] of [["player:gesture", { gesture: "fart" }], ["player:move", pose]] as const) {
      expect(await emitAck(guest, event, { ...auth, ...payload })).toMatchObject({ ok: false });
      expect(await emitAck(host, event, { ...auth, ...payload, sessionToken: "s_" + "0".repeat(24) })).toMatchObject({ ok: false });
    }
    expect(await emitAck(host, "player:move", { ...auth, ...pose, x: -0.1 })).toMatchObject({ ok: false });
    expect(await emitAck(host, "player:move", { ...auth, ...pose, y: 1.1 })).toMatchObject({ ok: false });
    expect(await emitAck(host, "player:gesture", { ...auth, gesture: "unknown" })).toMatchObject({ ok: false });
    expect(await emitAck(host, "player:gesture", { ...auth, gesture: "fart" })).toEqual({ ok: true });
    expect(await emitAck(host, "player:gesture", { ...auth, gesture: "fart" })).toMatchObject({ ok: false, code: "RATE_LIMITED" });
    expect(await emitAck(host, "player:move", { ...auth, ...pose })).toEqual({ ok: true });
    await Promise.all([guest, outsider].map(socket => emitAck(socket, "clock:sync", {})));
    const expected = [{ playerId: auth.playerId, gesture: "fart" }, { playerId: auth.playerId, ...pose }];
    expect(events).toEqual([expected, expected, []]);
    expect(runtime.rooms.getPublicState(auth.roomCode)).toEqual(before);
  });

  it("rolls once on the server and sends the same result to both players, rejecting supplied outcomes", async () => {
    const host = await connectClient(), guest = await connectClient();
    const auth = authFrom(await emitAck(host, "room:create", { name: "Host" }));
    await emitAck(guest, "room:join", { name: "Guest", roomCode: auth.roomCode });
    const request = { ...auth, gesture: "dice" };
    const events = [host, guest].map(socket => {
      const received: unknown[] = [];
      socket.on("table:gesture", event => received.push(event));
      return received;
    });
    vi.mocked(crypto.randomInt).mockClear().mockImplementation(() => 4);
    expect(await emitAck(host, "player:gesture", { ...request, value: 6 })).toMatchObject({ ok: false });
    expect(await emitAck(host, "player:gesture", request)).toEqual({ ok: true });
    expect(await emitAck(host, "player:gesture", request)).toMatchObject({ ok: false, code: "RATE_LIMITED" });
    await emitAck(guest, "clock:sync", {});
    expect(crypto.randomInt).toHaveBeenCalledExactlyOnceWith(1, 7);
    const roll = { playerId: auth.playerId, gesture: "dice", value: 4 };
    expect(events).toEqual([[roll], [roll]]);
  });

  it("replays only a resting position to a late arrival and resets it on disconnect", async () => {
    const host = await connectClient(), guest = await connectClient();
    const auth = authFrom(await emitAck(host, "room:create", { name: "Host" }));
    const pose = { x: 0.2, y: 0.8, jump: true, seated: false };
    await emitAck(host, "player:move", { ...auth, ...pose });
    const updates: unknown[] = [];
    guest.once("room:state", () => updates.push("roster"));
    guest.on("table:move", value => updates.push(value));
    const peer = authFrom(await emitAck(guest, "room:join", { name: "Guest", roomCode: auth.roomCode }));
    await emitAck(guest, "clock:sync", {});
    const resting = { ...pose, playerId: auth.playerId, jump: false };
    expect(updates).toEqual(["roster", resting]);
    const disconnected = waitForNextRoomState(guest, state => !state.players[0].connected);
    host.disconnect();
    await disconnected;
    expect(updates).toEqual(["roster", resting, { ...resting, seated: true }]);
    const late = await connectClient();
    late.on("table:move", value => updates.push(value));
    await emitAck(late, "room:join", { name: "Late", roomCode: peer.roomCode });
    await emitAck(late, "clock:sync", {});
    expect(updates).toHaveLength(3);
  });

  it("lets ten players move on one IP without consuming the budget for gameplay", async () => {
    const { sockets, auths, roomCode } = await createStartedClients(10);
    const state = runtime.rooms.getPublicState(roomCode);
    expect(await emitAck(sockets[0], "player:avatar", { ...auths[0], avatar: "penguin" })).toMatchObject({ ok: false, code: "WRONG_PHASE" });
    const pose = { x: 0.5, y: 0.5, jump: false, seated: false };
    const acknowledgements = await Promise.all(sockets.flatMap((socket, i) =>
      Array.from({ length: 15 }, () => emitAck(socket, "player:move", { ...auths[i], ...pose }))));
    expect(acknowledgements.every(ack => ack.ok)).toBe(true);
    expect(await emitAck(sockets[1], "player:gesture", { ...auths[1], gesture: "fart" })).toEqual({ ok: true });
    expect(runtime.rooms.getPublicState(roomCode)).toEqual(state);
    const leader = auths.findIndex(auth => auth.playerId === state.leaderId);
    const team = auths.slice(0, state.teamSize).map(auth => auth.playerId);
    expect(await emitAck(sockets[leader], "team:propose", { ...auths[leader], team })).toEqual({ ok: true });
  });
});

describe("Lean socket protocol", () => {
  const leanClient = () => connectClient(undefined, { lean: 1 });

  function watchFrames(socket: ClientSocket) {
    const frames: TableFrame[] = [];
    socket.on("room:frame", frame => frames.push(frame));
    return frames;
  }

  function snapshot({ roomCode, playerId }: Auth) {
    return { room: runtime.rooms.getPublicState(roomCode), personal: runtime.rooms.getPrivateState(roomCode, playerId) };
  }

  it("checks fixture reach during a walk and broadcasts a single change to this room only", async () => {
    const host = await leanClient(), guest = await leanClient(), other = await leanClient();
    const { roomCode, playerId } = authFrom(await emitAck(host, "room:create", { name: "Host" }));
    await emitAck(guest, "room:join", { roomCode, name: "Guest" });
    const open = { op: "fixture", id: FRONT_DOOR.id, on: true };
    expect(await emitAck(other, "s", open)).toMatchObject({ ok: false, code: "SESSION_INVALID" });
    const outside = authFrom(await emitAck(other, "room:create", { name: "Elsewhere" }));
    const frames = watchFrames(host);
    const events = [host, guest, other].map(socket => {
      const received: unknown[] = [];
      socket.on("table:scene", echo => received.push(echo));
      return received;
    });
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const visit = encodeWalk({ ...toUnit(0, 5), seated: false, jump: false,
      route: { ...toUnit(FRONT_DOOR.x, FRONT_DOOR.z - 1), ms: 1500 } });
    expect(await emitAck(host, "s", open)).toMatchObject({ ok: false, code: "NOT_AUTHORIZED" });
    expect(await host.timeout(1000).emitWithAck("m", visit)).toEqual({ ok: true });
    now += 500;
    expect(await emitAck(host, "s", open)).toMatchObject({ ok: false, code: "NOT_AUTHORIZED" });
    now += 1000;
    expect(await emitAck(host, "s", { ...open, playerId })).toMatchObject({ ok: false });
    expect(await host.timeout(1000).emitWithAck("s", open, playerId)).toMatchObject({ ok: false });
    expect(await emitAck(host, "s", open)).toEqual({ ok: true });
    now += SCENE_COOLDOWN_MS;
    expect(await emitAck(host, "s", open)).toMatchObject({ ok: false, code: "REQUEST_CONFLICT" });
    await Promise.all([guest, other].map(peer => emitAck(peer, "clock:sync", {})));
    const echo = { k: "fixture", id: open.id, on: true, playerId };
    expect(events).toEqual([[echo], [echo], []]);
    expect(frames).toHaveLength(0);
    expect(runtime.rooms.getPublicState(roomCode).scene).toEqual({ revision: 1, cups: {}, fixtures: [MAIN_SWITCH.id, open.id] });
    expect(runtime.rooms.getPublicState(outside.roomCode).scene).toEqual({ revision: 0, cups: {} });
  });

  it("authorizes flight after a sip and replays the airborne pose to a late guest", async () => {
    const host = await leanClient(), guest = await leanClient(), late = await leanClient();
    const { roomCode, playerId } = authFrom(await emitAck(host, "room:create", { name: "Host" }));
    await emitAck(guest, "room:join", { name: "Guest", roomCode });
    const point = { ...toUnit(0, BAR.front + .5), seated: false, jump: false };
    const fly = encodeWalk({ ...point, flying: true });
    const moved = vi.fn(), replay = vi.fn();
    guest.on("m", moved);
    late.on("table:move", replay);
    expect(await host.timeout(1000).emitWithAck("m", fly)).toMatchObject({ ok: false, code: "INVALID_ACTION" });
    expect(await host.timeout(1000).emitWithAck("m", encodeWalk(point))).toEqual({ ok: true });
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    for (const op of [{ op: "pour", pour: 2 }, { op: "pour", pour: 2 }, { op: "pour", pour: 2 }, { op: "sip" }]) {
      now += 1000;
      expect(await emitAck(host, "s", op)).toEqual({ ok: true });
    }
    expect(await host.timeout(1000).emitWithAck("m", fly)).toEqual({ ok: true });
    const frames = watchFrames(late);
    await emitAck(late, "room:join", { name: "Late", roomCode });
    await Promise.all([late, guest].map(client => emitAck(client, "clock:sync", {})));
    expect(moved.mock.calls).toEqual([[0, encodeWalk(point)], [0, fly]]);
    expect(frames[0].room.scene?.effects?.[playerId]?.kinds).toEqual(["glow"]);
    expect(replay).toHaveBeenCalledWith(expect.objectContaining({ playerId, flying: true }));
  });

  it("restores all-off lighting on late join, sync and socket replacement and revokes the old socket", async () => {
    const host = await leanClient(), guest = await leanClient(), replacement = await leanClient();
    const auth = authFrom(await emitAck(host, "room:create", { name: "Host" }));
    const off = { op: "fixture", id: MAIN_SWITCH.id, on: false };
    const pose = encodeWalk({ ...toUnit(MAIN_SWITCH.x, MAIN_SWITCH.z - 1), seated: false, jump: false });
    expect(await host.timeout(1000).emitWithAck("m", pose)).toEqual({ ok: true });
    expect(await emitAck(host, "s", off)).toEqual({ ok: true });
    const frames = watchFrames(guest), fresh = watchFrames(replacement);
    const peer = authFrom(await emitAck(guest, "room:join", { name: "Late", roomCode: auth.roomCode }));
    expect(await emitAck(guest, "room:sync", peer)).toEqual({ ok: true });
    expect(await emitAck(replacement, "room:rejoin", auth)).toMatchObject({ ok: true });
    expect(frames).toHaveLength(2);
    expect(fresh).toHaveLength(1);
    for (const frame of [...frames, ...fresh]) {
      expect(frame).toMatchObject({ room: { scene: { fixtures: [], revision: 1 } } });
    }
    expect(await emitAck(host, "s", { ...off, on: true })).toMatchObject({ ok: false, code: "SESSION_INVALID" });
    expect(await emitAck(replacement, "room:restart", auth)).toEqual({ ok: true });
    expect(runtime.rooms.getPublicState(auth.roomCode).scene?.fixtures).toEqual([]);
    expect(await emitAck(replacement, "s", { ...off, on: true })).toMatchObject({ ok: false, code: "NOT_AUTHORIZED" });
  });

  it("syncs each pour once at both ends of the bar and preserves the full glass on return to a seat", async () => {
    const host = await leanClient(), guest = await leanClient();
    const auth = authFrom(await emitAck(host, "room:create", { name: "Host" }));
    const peer = authFrom(await emitAck(guest, "room:join", { roomCode: auth.roomCode, name: "Guest" }));
    const frames = watchFrames(guest);
    const events = [host, guest].map(socket => {
      const rows: unknown[] = [];
      socket.on("table:scene", echo => rows.push(echo));
      return rows;
    });
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const pour = (client: ClientSocket, pour: number) => client.timeout(1000).emitWithAck("s", { op: "pour", pour });
    const west = { ...toUnit(BAR.west, BAR.front + .5), jump: false, seated: false };
    const east = { ...toUnit(BAR.east, BAR.front + .5), jump: false, seated: false };
    expect(await pour(host, 1)).toMatchObject({ ok: false, code: "NOT_AUTHORIZED" });
    expect(await host.timeout(1000).emitWithAck("m", encodeWalk(west))).toEqual({ ok: true });
    expect(await emitAck(guest, "player:move", { ...peer, ...east })).toEqual({ ok: true });
    expect(await pour(guest, 0)).toEqual({ ok: true });
    const cup = { mix: [1, 4, 2], left: 4, seal:seal([1,4,2]) };
    for (const measure of cup.mix) {
      expect(await pour(host, measure)).toEqual({ ok: true });
      now += SCENE_COOLDOWN_MS;
    }
    const seated = encodeWalk({ ...west, seated: true });
    expect(await host.timeout(1000).emitWithAck("m", seated)).toEqual({ ok: true });
    expect(await host.timeout(1000).emitWithAck("s", { op: "put" })).toMatchObject({ ok: false, code: "NOT_AUTHORIZED" });
    await emitAck(guest, "clock:sync", {});
    const expected = [
      { k: "pour", playerId: peer.playerId, pour: 0 },
      { k: "pour", playerId: auth.playerId, pour: 1 },
      { k: "pour", playerId: auth.playerId, pour: 4 },
      { k: "cup", playerId: auth.playerId, cup },
    ];
    expect(events).toEqual([expected, expected]);
    expect(frames).toHaveLength(0);
    expect(runtime.rooms.getPublicState(auth.roomCode).scene?.cups[auth.playerId]).toEqual(cup);
  });

  it("sends a personal snapshot followed by ordered roster, outfit and ready deltas", async () => {
    const host = await leanClient(), guest = await leanClient();
    const frames = watchFrames(host), guestFrames = watchFrames(guest);
    const legacy = vi.fn();
    host.on("room:state", legacy).on("player:privateState", legacy);
    const auth = authFrom(await emitAck(host, "room:create", { name: "Host", avatar: "ice" }));
    expect(frames).toEqual([snapshot(auth)]);
    const peer = authFrom(await emitAck(guest, "room:join", { roomCode: auth.roomCode, name: "Guest", avatar: "pig" }));
    expect(guestFrames).toEqual([snapshot(peer)]);
    expect(guestFrames[0]).toMatchObject({ room: { players: [{ avatar: "ice" }, { avatar: "pig" }] } });
    expect(await emitAck(guest, "player:avatar", { ...peer, avatar: "twin" })).toEqual({ ok: true });
    expect(await emitAck(guest, "player:setReady", { ...peer, ready: true })).toEqual({ ok: true });
    const expected = snapshot(auth);
    expect(await emitAck(host, "clock:sync", {})).toMatchObject({ ok: true, revision: expected.room.revision });
    expect(legacy).not.toHaveBeenCalled();
    expect(frames).toHaveLength(4);
    expect(frames[1]).toMatchObject({ base: frames[0].room.revision, room: { players: guestFrames[0].room.players } });
    for (const [i, change] of [[2, { avatar: "penguin" }], [3, { ready: true }]] as const) {
      expect(frames[i]).toMatchObject({ base: frames[i - 1].room.revision, seats: [[1, change]] });
      expect(frames[i].room).not.toHaveProperty("players");
    }
    for (const [received, owner] of [[frames, auth], [guestFrames, peer]] as const) {
      const view = received.reduce<TableView | null>((previous, frame) =>
        restoreView(frame, previous?.room ?? null, previous?.personal ?? null), null);
      expect(view).toEqual(snapshot(owner));
      expect(JSON.stringify(received)).not.toContain("sessionToken");
    }
  });

  it("replaces the baseline on sync and rejoin, revoking compact commands on the old socket", async () => {
    const first = await leanClient(), replacement = await leanClient();
    const frames = watchFrames(first), fresh = watchFrames(replacement);
    const auth = authFrom(await emitAck(first, "room:create", { name: "Host", avatar: "phone" }));
    expect(await emitAck(first, "player:avatar", { ...auth, avatar: "bun" })).toEqual({ ok: true });
    expect(frames.at(-1)).toHaveProperty("base");
    expect(await emitAck(first, "room:sync", auth)).toEqual({ ok: true });
    expect(frames.at(-1)).toEqual(snapshot(auth));
    expect(await emitAck(replacement, "room:rejoin", auth)).toMatchObject({ ok: true, ...auth });
    expect(fresh).toEqual([snapshot(auth)]);
    expect(await first.timeout(1000).emitWithAck("m", [100, 300, 0])).toMatchObject({ ok: false });
    expect(await emitAck(first, "g", { gesture: "fart" })).toMatchObject({ ok: false });
    expect(await emitAck(replacement, "g", { gesture: "fart" })).toEqual({ ok: true });
    expect(await emitAck(replacement, "player:avatar", { ...auth, avatar: "ice" })).toEqual({ ok: true });
    expect(fresh[1]).toMatchObject({ base: fresh[0].room.revision, seats: [[0, { avatar: "ice" }]] });
    await emitAck(first, "clock:sync", {});
    expect(frames).toHaveLength(3);
  });

  it("relays compact walks by seat, sends legacy endpoints and scopes gestures to the table", async () => {
    const host = await leanClient(), mover = await leanClient(), legacy = await connectClient(), outsider = await leanClient();
    const { roomCode } = authFrom(await emitAck(host, "room:create", { name: "Host" }));
    const { playerId } = authFrom(await emitAck(mover, "room:join", { roomCode, name: "Walker" }));
    await emitAck(legacy, "room:join", { roomCode, name: "Legacy" });
    await emitAck(outsider, "room:create", { name: "Other" });
    const before = runtime.rooms.getPublicState(roomCode);
    const events = [host, mover, legacy, outsider].map(socket => {
      const received: unknown[] = [];
      for (const event of ["m", "table:move", "table:gesture"]) socket.on(event, (...args) => received.push([event, ...args]));
      return received;
    });
    // A jump along the route.
    const packet = [250, 500, 1, 750, 250, 215];
    mover.emit("m", packet);
    expect(await emitAck(mover, "g", { gesture: "fart" })).toEqual({ ok: true });
    expect(await emitAck(mover, "g", { gesture: "dice" })).toMatchObject({ ok: false, code: "RATE_LIMITED" });
    const late = await leanClient(), replay = vi.fn();
    late.on("table:move", replay);
    expect(runtime.rooms.getPublicState(roomCode)).toEqual(before);
    await emitAck(late, "room:join", { roomCode, name: "Late" });
    await emitAck(late, "clock:sync", {});
    expect(replay).toHaveBeenCalledExactlyOnceWith({ playerId, x: .75, y: .25, jump: false, seated: false });
    const returnPacket = [500, 500, 2];
    expect(await mover.timeout(1000).emitWithAck("m", returnPacket)).toEqual({ ok: true });
    await Promise.all([host, legacy, outsider].map(socket => emitAck(socket, "clock:sync", {})));
    const gesture = ["table:gesture", { playerId, gesture: "fart" }];
    expect(events).toEqual([
      [["m", 1, packet], gesture, ["m", 1, returnPacket]],
      [gesture],
      [["table:move", { playerId, x: .75, y: .25, jump: true, seated: false }], gesture,
        ["table:move", { playerId, x: .5, y: .5, jump: false, seated: true }]],
      [],
    ]);
  });

  it("rejects unbound, legacy, forged and malformed compact packets before broadcasting", async () => {
    const host = await leanClient(), guest = await leanClient(), legacy = await connectClient();
    const auth = authFrom(await emitAck(host, "room:create", { name: "Host" }));
    await emitAck(legacy, "room:join", { roomCode: auth.roomCode, name: "Legacy" });
    const received = vi.fn();
    host.on("m", received).on("table:gesture", received);
    const pose = [125, 500, 0];
    for (const socket of [guest, legacy]) {
      expect(await socket.timeout(1000).emitWithAck("m", pose)).toMatchObject({ ok: false });
      expect(await emitAck(socket, "g", { gesture: "fart" })).toMatchObject({ ok: false });
    }
    const peer = authFrom(await emitAck(guest, "room:join", { roomCode: auth.roomCode, name: "Guest" }));
    expect(await emitAck(guest, "player:avatar", { ...auth, avatar: "bun" })).toMatchObject({ ok: false });
    // Unknown flags, seated routes, bad coordinates, invalid times and extra fields.
    for (const packet of [[...pose, auth.playerId], [0, 0, 4], [250, 500, 5, 750, 250, 215],
      [1001, 0, 0], [250, 500, 13, 750, 250, 215], [0, .5, 0],
      [0, 0, 2, 100, 100, 200], [0, 0, 3, 100, 100, 200], [0, 0, 7, 100, 100, 200], [0, 0, 0, 3001, 0, 400],
      [0, 0, 1, 50, 50, 0], [0, 0, 0, 50, 50, 2501]]) {
      expect(await guest.timeout(1000).emitWithAck("m", packet)).toMatchObject({ ok: false });
    }
    expect(await guest.timeout(1000).emitWithAck("m", pose, auth.playerId)).toMatchObject({ ok: false });
    for (const payload of [{ gesture: "hand" }, { gesture: "cheers" }, { gesture: "laugh" }, { gesture: "fart", ...auth }, { gesture: "dice", value: 6 }, { gesture: "unknown" }]) {
      expect(await emitAck(guest, "g", payload)).toMatchObject({ ok: false });
    }
    expect(await emitAck(guest, "g", { gesture: "fart" })).toEqual({ ok: true });
    await emitAck(host, "clock:sync", {});
    expect(received).toHaveBeenCalledExactlyOnceWith({ playerId: peer.playerId, gesture: "fart" });
  });
});

describe("Socket lobby state synchronization", () => {
  it("requires the new command envelope and exposes a read-only clock sample", async () => {
    const client = await connectClient();
    expect(await client.timeout(1000).emitWithAck("room:create", { name: "Legacy" })).toMatchObject({ ok: false, code: "PROTOCOL_MISMATCH" });
    expect(runtime.rooms.roomCodes()).toEqual([]);
    const time = await client.timeout(1000).emitWithAck("clock:sync", {});
    expect(time).toMatchObject({ ok: true, protocolVersion: 6 });
    expect(time.serverSentAt).toBeGreaterThanOrEqual(time.serverReceivedAt);
  });

  it("replays room creation and rejects reuse of its request id for a different intent", async () => {
    const client = await connectClient();
    const payload = commandPayload("room:create", { name: "Host" });
    const first = await client.timeout(1000).emitWithAck("room:create", payload);
    expect(first.ok).toBe(true);
    expect(await client.timeout(1000).emitWithAck("room:create", payload)).toEqual(first);
    expect(runtime.rooms.roomCodes()).toEqual([first.roomCode]);
    expect(await client.timeout(1000).emitWithAck("room:create", { ...payload, name: "Different" })).toMatchObject({ ok: false, code: "REQUEST_CONFLICT" });
    expect(runtime.rooms.roomCodes()).toHaveLength(1);
  });

  it("only returns command receipts to their owner without executing a mutation", async () => {
    const client = await connectClient();
    const other = await connectClient();
    const creation = commandPayload("room:create", { name: "Host" });
    const auth = authFrom(await client.timeout(1000).emitWithAck("room:create", creation));
    const entryQuery = { event: "room:create", requestId: creation.requestId };
    expect(await client.timeout(1000).emitWithAck("command:status", entryQuery)).toMatchObject({ ok: true, result: { ok: true, ...auth } });
    expect(await other.timeout(1000).emitWithAck("command:status", entryQuery)).toEqual({ ok: true, result: null });
    const leave = commandPayload("room:leave", auth);
    expect(await client.timeout(1000).emitWithAck("room:leave", leave)).toEqual({ ok: true });
    const query = { event: "room:leave", requestId: leave.requestId, sessionToken: auth.sessionToken };
    expect(await client.timeout(1000).emitWithAck("command:status", query)).toEqual({ ok: true, result: { ok: true } });
    expect(await other.timeout(1000).emitWithAck("command:status", { ...query, sessionToken: `s_${"f".repeat(24)}` })).toEqual({ ok: true, result: null });
    expect(await client.timeout(1000).emitWithAck("command:status", { ...query, event: "room:dissolve" })).toEqual({ ok: true, result: null });
    expect(runtime.rooms.roomCodes()).toEqual([]);
  });

  it("broadcasts a leader withdrawal and fences off late votes and retries from the replacement proposal", async () => {
    const { sockets, auths, roomCode, trackers } = await createStartedClients();
    const first = runtime.rooms.getPublicState(roomCode);
    const leader = auths.findIndex(auth => auth.playerId === first.leaderId);
    const voter = (leader + 1) % auths.length;
    const team = auths.slice(0, 2).map(auth => auth.playerId);
    expect(await emitAck(sockets[leader], "team:propose", { ...auths[leader], questIndex: 1, team })).toEqual({ ok: true });
    expect(await emitAck(sockets[voter], "vote:submit", { ...auths[voter], approved: false })).toEqual({ ok: true });
    const voting = runtime.rooms.getPublicState(roomCode);
    expect(runtime.rooms.getPrivateState(roomCode, auths[voter].playerId).canWithdraw).toBe(false);
    expect(await emitAck(sockets[voter], "team:withdraw", auths[voter])).toMatchObject({ ok: false, code: "NOT_AUTHORIZED" });
    expect(runtime.rooms.getPublicState(roomCode)).toEqual(voting);
    const withdrawal = commandPayload("team:withdraw", auths[leader], voting.phaseId);
    const send = () => sockets[leader].timeout(1000).emitWithAck("team:withdraw", withdrawal);
    expect(await send()).toEqual({ ok: true });
    for (const tracker of trackers) {
      const state = await tracker.waitFor(s => s.phase === "team" && s.phaseId !== first.phaseId);
      expect(state.phaseId).not.toBe(voting.phaseId);
      expect(state).toMatchObject({ leaderId: first.leaderId, questIndex: 1, proposal: [], voteSubmitted: [], history: [], rejectCount: 0 });
    }
    expect(await emitAck(sockets[leader], "team:propose", { ...auths[leader], team })).toEqual({ ok: true });
    const replacement = runtime.rooms.getPublicState(roomCode);
    expect(replacement.voteSubmitted).toEqual([first.leaderId]);
    expect(await send()).toEqual({ ok: true });
    const late = commandPayload("vote:submit", { ...auths[voter], approved: true }, voting.phaseId);
    expect(await sockets[voter].timeout(1000).emitWithAck("vote:submit", late)).toMatchObject({ ok: false, code: "STALE_PHASE" });
    expect(runtime.rooms.getPublicState(roomCode)).toEqual(replacement);
  });

  it("does not replay an old vote into a later voting phase, even when the original receipt is successful", async () => {
    const { sockets, auths, roomCode, trackers } = await createStartedClients();
    const first = runtime.rooms.getPublicState(roomCode);
    const leader = auths.findIndex(auth => auth.playerId === first.leaderId);
    const voter = auths.length - 1;
    const team = auths.slice(0, 2).map(auth => auth.playerId);
    await emitAck(sockets[leader], "team:propose", { ...auths[leader], team });
    const old = commandPayload("vote:submit", { ...auths[voter], approved: true }, runtime.rooms.getPublicState(roomCode).phaseId);
    expect((await sockets[voter].timeout(1000).emitWithAck("vote:submit", old)).ok).toBe(true);
    for (let index = 0; index < sockets.length; index++) if (![leader, voter].includes(index)) await emitAck(sockets[index], "vote:submit", { ...auths[index], approved: true });
    for (let index = 0; index < 2; index++) await emitAck(sockets[index], "mission:submit", { ...auths[index], failed: false });
    await trackers[0].waitFor(state => state.phase === "speech");
    for (let index = 0; index < auths.length; index++) {
      const speaker = auths.findIndex(auth => auth.playerId === runtime.rooms.getPublicState(roomCode).timer?.speakerId);
      await emitAck(sockets[speaker], "speech:end", auths[speaker]);
    }
    const next = runtime.rooms.getPublicState(roomCode);
    const nextLeader = auths.findIndex(auth => auth.playerId === next.leaderId);
    await emitAck(sockets[nextLeader], "team:propose", { ...auths[nextLeader], team });
    expect(runtime.rooms.getPublicState(roomCode).phaseId).not.toBe(old.phaseId);
    const before = runtime.rooms.getPublicState(roomCode).voteSubmitted;
    expect(await sockets[voter].timeout(1000).emitWithAck("vote:submit", { ...old, requestId: `r_${"f".repeat(32)}` })).toMatchObject({ ok: false, code: "STALE_PHASE" });
    expect(await sockets[voter].timeout(1000).emitWithAck("vote:submit", old)).toEqual({ ok: true });
    expect(runtime.rooms.getPublicState(roomCode).voteSubmitted).toEqual(before);
  });

  it("replays a successful leave after unbinding and refuses expired or future-dated commands", async () => {
    const client = await connectClient();
    const creation = commandPayload("room:create", { name: "Host" });
    expect(await client.timeout(1000).emitWithAck("room:create", { ...creation, issuedAt: Date.now() - 601000 })).toMatchObject({ ok: false, code: "REQUEST_EXPIRED" });
    expect(await client.timeout(1000).emitWithAck("room:create", { ...creation, issuedAt: Date.now() + 31000 })).toMatchObject({ ok: false, code: "REQUEST_EXPIRED" });
    const auth = authFrom(await client.timeout(1000).emitWithAck("room:create", creation));
    const leave = commandPayload("room:leave", auth);
    expect(await client.timeout(1000).emitWithAck("room:leave", leave)).toEqual({ ok: true });
    expect(await client.timeout(1000).emitWithAck("room:leave", leave)).toEqual({ ok: true });
    expect(runtime.rooms.getRoom(auth.roomCode)).toBeNull();
  });

  it("rejects inherited and unknown event names and keeps the connection usable", async () => {
    const client = await connectClient();
    for (const event of ["__proto__", "constructor", "toString", "hasOwnProperty", "unknown:event"]) {
      expect(await emitAck(client, event, {})).toMatchObject({ ok: false, error: "请求格式不正确。" });
    }
    expect((await emitAck(client, "room:create", { name: "StillConnected" })).ok).toBe(true);
  });
  it("rejects malformed payloads, duplicate room entry and unaffiliated mutation before changing state", async () => {
    const host = await connectClient();
    const auth = authFrom(await emitAck(host, "room:create", { name: "Host" }));
    const other = await connectClient();
    const guest = authFrom(await emitAck(other, "room:join", { roomCode: auth.roomCode, name: "Guest" }));
    const before = runtime.rooms.getPublicState(auth.roomCode);
    expect(await emitAck(other, "player:setReady", { ...guest, ready: "false" })).toMatchObject({ ok: false, error: "请求格式不正确。" });
    expect(await emitAck(other, "room:create", { name: "Duplicate" })).toMatchObject({ ok: false, error: "请先离开当前房间。" });
    expect(await emitAck(other, "room:dissolve", auth)).toMatchObject({ ok: false, error: "请先恢复当前玩家会话。" });
    expect(runtime.rooms.getPublicState(auth.roomCode)).toEqual(before);
  });

  it("limits sync bursts without disconnecting an otherwise valid player", async () => {
    const host = await connectClient();
    const auth = authFrom(await emitAck(host, "room:create", { name: "Host" }));
    const responses = [];
    for (let i = 0; i < 8; i++) responses.push(await emitAck(host, "room:sync", auth));
    expect(responses.some(response => !response.ok && response.error?.includes("频繁"))).toBe(true);
    expect(host.connected).toBe(true);
    expect(runtime.rooms.getPublicState(auth.roomCode).players).toHaveLength(1);
  });

  it("reports unavailable voice without issuing a token when the media backend is not configured", async () => {
    const host = await connectClient();
    const auth = authFrom(await emitAck(host, "room:create", { name: "Host" }));
    expect(await emitAck(host, "voice:join", auth)).toMatchObject({ ok: false, error: "语音服务尚未配置。" });
  });

  it("caps concurrent rooms created from the same source", async () => {
    for (let i = 0; i < 5; i++) {
      const client = await connectClient();
      expect((await emitAck(client, "room:create", { name: `Host${i}` })).ok).toBe(true);
    }
    const client = await connectClient();
    expect(await emitAck(client, "room:create", { name: "Extra" })).toMatchObject({ ok: false, error: "当前来源的活跃房间已达上限。" });
  });
  it.each(["male", "female"] as const)("broadcasts a non-host first leader but keeps %s servant art private", async variant => {
    vi.mocked(crypto.randomInt).mockImplementation(max => max === 2 ? variant === "female" ? 1 : 0 : max - 1);
    const { sockets, auths, roomCode } = await createStartedClients(7);
    const publicState = runtime.rooms.getPublicState(roomCode);
    expect(publicState.leaderId).toBe(auths[6].playerId);
    expect(publicState.players.every(player => !("servantVariant" in player))).toBe(true);
    const states = await Promise.all(sockets.map(async (socket, index) => {
      const nextPrivate = new Promise<PrivatePlayerState>(resolve => socket.once("player:privateState", resolve));
      expect((await emitAck(socket, "room:sync", auths[index])).ok).toBe(true);
      return nextPrivate;
    }));
    for (const [index, privateState] of states.entries()) {
      expect(privateState.playerId).toBe(auths[index].playerId);
      expect(privateState.canPropose).toBe(index === 6);
      expect(privateState.role).not.toBe("minion");
      expect(privateState.servantVariant).toBe(privateState.role === "servant" ? variant : null);
    }
    const servantCount = states.filter(state => state.role === "servant").length;
    expect(runtime.rooms.getPublicState(roomCode).servantCounts).toEqual({ male: variant === "male" ? servantCount : 0, female: variant === "female" ? servantCount : 0 });
  });

  it("starts an AI proposal when the randomly selected first leader is an AI", async () => {
    const host = await connectClient();
    const states = trackRoomStates(host);
    const auth = authFrom(await emitAck(host, "room:create", { name: "Host", targetPlayerCount: 5 }));
    expect((await emitAck(host, "room:addAI", { ...auth, count: 4 })).ok).toBe(true);
    vi.mocked(crypto.randomInt).mockImplementation(max => max === 5 ? 2 : 0);
    expect((await emitAck(host, "room:start", auth)).ok).toBe(true);
    const vote = await states.waitFor(state => state.phase === "vote", 3000);
    expect(vote.leaderId).toBe(vote.players[2].id);
    expect(vote.leaderId).not.toBe(auth.playerId);
    expect(runtime.rooms.getPrivateState(auth.roomCode, auth.playerId).canVote).toBe(true);
  });

  it("shares ordered draft seats only with this table, replays after the roster and keeps proposals authoritative", async () => {
    const { sockets, auths, roomCode } = await createStartedClients();
    const state = runtime.rooms.getPublicState(roomCode);
    const captain = auths.findIndex(auth => auth.playerId === state.leaderId);
    const leader = sockets[captain];
    const guest = (captain + 1) % sockets.length;
    const outsider = await connectClient();
    await emitAck(outsider, "room:create", { name: "Other table" });
    const previews = [...sockets, outsider].map(socket => {
      const received: unknown[] = [];
      socket.on("team:draft", value => received.push(value));
      return received;
    });
    const first = { phaseId: state.phaseId, questIndex: 0, seats: [2, 0] };
    const removed = { ...first, seats: [0] };
    const changed = { ...first, questIndex: 2, seats: [0, 3, 1] };
    for (const draft of [first, removed, changed]) expect(await emitAck(leader, "team:draft", draft)).toEqual({ ok: true });
    await Promise.all([...sockets, outsider].map(client => emitAck(client, "clock:sync", {})));
    expect(previews).toEqual([...sockets.map((_, i) => i === captain ? [] : [first, removed, changed]), []]);
    expect(runtime.rooms.getPublicState(roomCode)).toEqual(state);

    const replacement = await connectClient(undefined, { lean: 1 });
    const replay: unknown[] = [];
    replacement.on("room:frame", () => replay.push("roster"));
    replacement.on("team:draft", value => replay.push(value));
    expect((await emitAck(replacement, "room:rejoin", auths[guest])).ok).toBe(true);
    expect(replay).toEqual(["roster", changed]);
    const team = [4, 1].map(i => state.players[i].id);
    expect((await emitAck(leader, "team:propose", { ...auths[captain], team })).ok).toBe(true);
    const vote = runtime.rooms.getPublicState(roomCode);
    expect(vote).toMatchObject({ phase: "vote", questIndex: 0, proposal: team });
    expect(runtime.rooms.getRoom(roomCode)?.teamDraft).toBeUndefined();
    expect((await emitAck(leader, "team:draft", { ...first, phaseId: vote.phaseId })).ok).toBe(false);
    expect((await emitAck(leader, "team:withdraw", auths[captain])).ok).toBe(true);
    const reopened = runtime.rooms.getPublicState(roomCode);
    expect(reopened).toMatchObject({ phase: "team", proposal: [], voteSubmitted: [] });
    await emitAck(replacement, "clock:sync", {});
    expect(replay.at(-1)).toEqual({ phaseId: reopened.phaseId, questIndex: 0, seats: [4, 1] });
    expect((await emitAck(leader, "team:draft", first)).ok).toBe(false);
  });

  it("rejects another player's rack, invalid picks and replaced captains, then clears on captain rotation", async () => {
    const { sockets, auths, roomCode, trackers } = await createStartedClients();
    const state = runtime.rooms.getPublicState(roomCode);
    const captain = auths.findIndex(auth => auth.playerId === state.leaderId);
    const guest = (captain + 1) % sockets.length;
    const draft = { phaseId: state.phaseId, questIndex: 0, seats: [guest] };
    const received: unknown[] = [];
    sockets[guest].on("team:draft", value => received.push(value));
    expect((await emitAck(sockets[guest], "team:draft", draft)).ok).toBe(false);
    for (const extra of [{ seats: [0, 0] }, { seats: [0, 1, 2] }, { seats: [5] }, { questIndex: 5 }, { playerId: state.leaderId }]) {
      expect((await emitAck(sockets[captain], "team:draft", { ...draft, ...extra })).ok).toBe(false);
    }
    expect((await emitAck(sockets[captain], "team:draft", draft)).ok).toBe(true);
    const replacement = await connectClient(undefined, { lean: 1 });
    const restored = vi.fn();
    replacement.on("team:draft", restored);
    expect((await emitAck(replacement, "room:rejoin", auths[captain])).ok).toBe(true);
    expect(restored).toHaveBeenCalledExactlyOnceWith(draft);
    expect((await emitAck(sockets[captain], "team:draft", draft)).ok).toBe(false);
    const next = trackers[guest].waitFor(s => s.phase === "team" && s.leaderId !== state.leaderId);
    replacement.disconnect();
    const rotated = await next;
    expect(rotated.phaseId).not.toBe(draft.phaseId);
    expect(runtime.rooms.getRoom(roomCode)?.teamDraft).toBeUndefined();
    expect(received).toEqual([draft]);
  });

  it("broadcasts mission presentation and speech to all players for a chosen quest", async () => {
    const { sockets, auths, roomCode, trackers } = await createStartedClients();
    const state = runtime.rooms.getPublicState(roomCode);
    const leaderIndex = auths.findIndex(a => a.playerId === state.leaderId);
    const team = auths.slice(0, 2).map(a => a.playerId);
    expect((await emitAck(sockets[leaderIndex], "team:propose", { ...auths[leaderIndex], questIndex: 1, team })).ok).toBe(true);
    for (const [index, auth] of auths.entries()) {
      if (index !== leaderIndex) expect((await emitAck(sockets[index], "vote:submit", { ...auth, approved: true })).ok).toBe(true);
    }
    const resultStates = trackers.map(t => t.waitFor(s => s.phase === "missionResult"));
    for (const [index, auth] of auths.entries()) {
      if (team.includes(auth.playerId)) expect((await emitAck(sockets[index], "mission:submit", { ...auth, failed: false })).ok).toBe(true);
    }
    for (const result of await Promise.all(resultStates)) {
      expect(result.history.at(-1)).toMatchObject({ type: "mission", quest: 2, team, result: "success", fails: 0 });
      expect(result.revealedRoles).toEqual([]);
      expect(result.proposal).toEqual([]);
      expect(result.timer?.kind).toBe("missionResult");
    }
    for (const speech of await Promise.all(trackers.map(t => t.waitFor(s => s.phase === "speech")))) {
      expect(speech.timer?.speakerId).toBeTruthy();
      expect(speech.timer?.durationMs).toBe(60_000);
    }
  });
  it.each([5, 7])("broadcasts a forced player-count launch to all %i clients", async (count) => {
    const { sockets, auths, roomCode } = await createStartedClients(count);
    const tracked = sockets.map(trackRoomStates);
    for (let attempt = 1; attempt < count; attempt++) {
      const state = runtime.rooms.getPublicState(roomCode);
      const leaderIndex = auths.findIndex(auth => auth.playerId === state.leaderId);
      expect((await emitAck(sockets[leaderIndex], "team:propose", { ...auths[leaderIndex], team: auths.slice(0, state.teamSize).map(a => a.playerId) })).ok).toBe(true);
      for (let index = 0; index < sockets.length; index++) {
        if (index !== leaderIndex) expect((await emitAck(sockets[index], "vote:submit", { ...auths[index], approved: false })).ok).toBe(true);
      }
      expect(runtime.rooms.getPublicState(roomCode)).toMatchObject({ phase: "proposalResult", rejectCount: attempt, winner: null });
      await tracked[0].waitFor(s => s.phase === "team" && s.rejectCount === attempt);
    }
    const state = runtime.rooms.getPublicState(roomCode);
    const leaderIndex = auths.findIndex(a => a.playerId === state.leaderId);
    const updates = tracked.map(t => t.waitFor(s => s.phase === "mission" && s.history.at(-1)?.forced === true));
    expect((await emitAck(sockets[leaderIndex], "team:propose", { ...auths[leaderIndex], team: auths.slice(0, state.teamSize).map(a => a.playerId) })).ok).toBe(true);
    for (const update of await Promise.all(updates)) {
      expect(update).toMatchObject({ phase: "mission", winner: null, rejectCount: count - 1, voteSubmitted: [] });
      expect(update.history.at(-1)).toMatchObject({ forced: true, approvals: 0, rejections: 0, result: "success" });
    }
    const voterIndex = (leaderIndex + 1) % sockets.length;
    expect((await emitAck(sockets[voterIndex], "vote:submit", { ...auths[voterIndex], approved: false })).ok).toBe(false);
    expect((await emitAck(sockets[0], "mission:submit", { ...auths[0], failed: false })).ok).toBe(true);
    expect(runtime.rooms.getPublicState(roomCode).missionSubmitted).toContain(auths[0].playerId);
  });

  it("broadcasts join, ready changes, and explicit leave to every remaining lobby client", async () => {
    const host = await connectClient();
    const player = await connectClient();
    const hostStates = trackRoomStates(host);
    const playerStates = trackRoomStates(player);

    const hostAck = await emitAck(host, "room:create", { name: "Host", targetPlayerCount: 5 });
    expect(hostAck.ok).toBe(true);
    const hostAuth = authFrom(hostAck);
    await hostStates.waitFor((state) => state.players.length === 1 && state.players[0]?.id === hostAuth.playerId);

    const joinAck = await emitAck(player, "room:join", { roomCode: hostAuth.roomCode, name: "P2" });
    expect(joinAck.ok).toBe(true);
    const playerAuth = authFrom(joinAck);
    const joined = (state: PublicRoomState) => state.players.some((candidate) => candidate.id === playerAuth.playerId);
    await Promise.all([hostStates.waitFor(joined), playerStates.waitFor(joined)]);

    const readyAck = await emitAck(player, "player:setReady", { ...playerAuth, ready: true });
    expect(readyAck.ok).toBe(true);
    const ready = (state: PublicRoomState) => state.players.some((candidate) => candidate.id === playerAuth.playerId && candidate.ready);
    await Promise.all([hostStates.waitFor(ready), playerStates.waitFor(ready)]);

    const cancelReadyAck = await emitAck(player, "player:setReady", { ...playerAuth, ready: false });
    expect(cancelReadyAck.ok).toBe(true);
    const notReady = (state: PublicRoomState) => state.players.some((candidate) => candidate.id === playerAuth.playerId && !candidate.ready);
    await Promise.all([hostStates.waitFor(notReady), playerStates.waitFor(notReady)]);

    const leaveAck = await emitAck(player, "room:leave", playerAuth);
    expect(leaveAck.ok).toBe(true);
    const removed = await hostStates.waitFor(
      (state) => state.players.length === 1 && !state.players.some((candidate) => candidate.id === playerAuth.playerId),
    );
    expect(removed.players[0]?.id).toBe(hostAuth.playerId);
  });

  it("removes disconnected lobby players after the reconnect grace window", async () => {
    const host = await connectClient();
    const player = await connectClient();
    const hostStates = trackRoomStates(host);

    const hostAck = await emitAck(host, "room:create", { name: "Host", targetPlayerCount: 5 });
    expect(hostAck.ok).toBe(true);
    const hostAuth = authFrom(hostAck);
    const joinAck = await emitAck(player, "room:join", { roomCode: hostAuth.roomCode, name: "P2" });
    expect(joinAck.ok).toBe(true);
    const playerAuth = authFrom(joinAck);
    await hostStates.waitFor((state) => state.players.some((candidate) => candidate.id === playerAuth.playerId));
    const beforeDisconnect = runtime.rooms.getPublicState(hostAuth.roomCode).revision!;

    player.disconnect();

    const disconnected = await hostStates.waitFor((state) => state.players.some((candidate) => candidate.id === playerAuth.playerId && !candidate.connected));
    expect(disconnected.revision).toBeGreaterThan(beforeDisconnect);
    const removed = await hostStates.waitFor(
      (state) => state.players.length === 1 && !state.players.some((candidate) => candidate.id === playerAuth.playerId),
    );
    expect(removed.players[0]?.id).toBe(hostAuth.playerId);
  });

  it("keeps a disconnected lobby player when they rejoin before the grace window expires", async () => {
    const host = await connectClient();
    const player = await connectClient();
    const hostStates = trackRoomStates(host);

    const hostAck = await emitAck(host, "room:create", { name: "Host", targetPlayerCount: 5 });
    expect(hostAck.ok).toBe(true);
    const hostAuth = authFrom(hostAck);
    const joinAck = await emitAck(player, "room:join", { roomCode: hostAuth.roomCode, name: "P2" });
    expect(joinAck.ok).toBe(true);
    const playerAuth = authFrom(joinAck);
    await hostStates.waitFor((state) => state.players.some((candidate) => candidate.id === playerAuth.playerId));
    const beforeDisconnect = runtime.rooms.getPublicState(hostAuth.roomCode).revision!;

    player.disconnect();
    const disconnected = await hostStates.waitFor((state) =>
      state.players.some((candidate) => candidate.id === playerAuth.playerId && !candidate.connected),
    );
    expect(disconnected.revision).toBeGreaterThan(beforeDisconnect);

    const rejoiningPlayer = await connectClient();
    const rejoinAck = await emitAck(rejoiningPlayer, "room:rejoin", playerAuth);
    expect(rejoinAck.ok).toBe(true);

    const restored = await hostStates.waitFor((state) =>
      state.players.some((candidate) => candidate.id === playerAuth.playerId && candidate.connected),
    );
    expect(restored.revision).toBeGreaterThan(disconnected.revision!);
    expect(restored.players.map((candidate) => candidate.id)).toContain(playerAuth.playerId);

    await new Promise((resolve) => setTimeout(resolve, 120));
    const syncAck = await emitAck(host, "room:sync", hostAuth);
    expect(syncAck.ok).toBe(true);
    const stillPresent = await hostStates.waitFor((state) =>
      state.players.some((candidate) => candidate.id === playerAuth.playerId && candidate.connected),
    );
    expect(stillPresent.players.map((candidate) => candidate.id)).toContain(playerAuth.playerId);
  });

  it("advances the revision when a socket switches from one valid player session to another", async () => {
    const host = await connectClient();
    const guest = await connectClient();
    const hostAuth = authFrom(await emitAck(host, "room:create", { name: "Host" }));
    const guestAuth = authFrom(await emitAck(guest, "room:join", { roomCode: hostAuth.roomCode, name: "Guest" }));
    const before = runtime.rooms.getPublicState(hostAuth.roomCode).revision!;

    expect((await emitAck(guest, "room:rejoin", hostAuth)).ok).toBe(true);

    const state = runtime.rooms.getPublicState(hostAuth.roomCode);
    expect(state.players.find(player => player.id === guestAuth.playerId)?.connected).toBe(false);
    expect(state.revision).toBeGreaterThan(before);
  });

  it("advances the revision when a retried entry restores a disconnected player", async () => {
    const cookie = "synthetic-entry-cookie";
    const host = await connectClient(cookie);
    const guest = await connectClient();
    const creation = commandPayload("room:create", { name: "Host" });
    const hostAuth = authFrom(await host.timeout(1000).emitWithAck("room:create", creation));
    await emitAck(guest, "room:join", { roomCode: hostAuth.roomCode, name: "Guest" });
    const guestStates = trackRoomStates(guest);
    host.disconnect();
    const disconnected = await guestStates.waitFor(state => state.players.some(player => player.id === hostAuth.playerId && !player.connected));
    const reconnected = await connectClient(cookie);

    expect(await reconnected.timeout(1000).emitWithAck("room:create", creation)).toMatchObject({ ok: true, ...hostAuth });

    const state = runtime.rooms.getPublicState(hostAuth.roomCode);
    expect(state.players.find(player => player.id === hostAuth.playerId)?.connected).toBe(true);
    expect(state.revision).toBeGreaterThan(disconnected.revision!);
  });

  it("returns authoritative room state on explicit client sync", async () => {
    const host = await connectClient();
    const player = await connectClient();
    const hostStates = trackRoomStates(host);

    const hostAck = await emitAck(host, "room:create", { name: "Host", targetPlayerCount: 5 });
    expect(hostAck.ok).toBe(true);
    const hostAuth = authFrom(hostAck);
    const joinAck = await emitAck(player, "room:join", { roomCode: hostAuth.roomCode, name: "P2" });
    expect(joinAck.ok).toBe(true);
    const playerAuth = authFrom(joinAck);
    await hostStates.waitFor((state) => state.players.some((candidate) => candidate.id === playerAuth.playerId));

    const readyAck = await emitAck(player, "player:setReady", { ...playerAuth, ready: true });
    expect(readyAck.ok).toBe(true);
    await hostStates.waitFor((state) => state.players.some((candidate) => candidate.id === playerAuth.playerId && candidate.ready));

    const nextSyncedState = waitForNextRoomState(
      host,
      (state) => state.players.some((candidate) => candidate.id === playerAuth.playerId && candidate.ready),
    );
    const syncAck = await emitAck(host, "room:sync", hostAuth);

    expect(syncAck.ok).toBe(true);
    await expect(nextSyncedState).resolves.toMatchObject({ roomCode: hostAuth.roomCode });
  });

  it("lets the host start when the target room is full and every non-host player is ready", async () => {
    const sockets = await Promise.all(Array.from({ length: 5 }, () => connectClient()));
    const trackers = sockets.map(trackRoomStates);

    const hostAck = await emitAck(sockets[0], "room:create", { name: "Host", targetPlayerCount: 5 });
    expect(hostAck.ok).toBe(true);
    const hostAuth = authFrom(hostAck);
    const playerAuths: Auth[] = [];

    for (let index = 1; index < sockets.length; index += 1) {
      const joinAck = await emitAck(sockets[index], "room:join", { roomCode: hostAuth.roomCode, name: `P${index + 1}` });
      expect(joinAck.ok).toBe(true);
      playerAuths.push(authFrom(joinAck));
    }

    await Promise.all(trackers.map((tracker) => tracker.waitFor((state) => state.players.length === 5)));

    for (const playerAuth of playerAuths) {
      const readyAck = await emitAck(sockets[playerAuths.indexOf(playerAuth) + 1], "player:setReady", { ...playerAuth, ready: true });
      expect(readyAck.ok).toBe(true);
    }

    const allNonHostsReady = (state: PublicRoomState) =>
      state.players.length === 5 && state.players.filter((player) => !player.isHost && player.ready).length === 4;
    await Promise.all(trackers.map((tracker) => tracker.waitFor(allNonHostsReady)));

    const startAck = await emitAck(sockets[0], "room:start", hostAuth);
    expect(startAck.ok).toBe(true);
    await Promise.all(trackers.map((tracker) => tracker.waitFor((state) => state.phase === "team")));
  });

  it("broadcasts a majority rejection, the automatic captain approval and direct next-leader selection", async () => {
    const { sockets, auths, roomCode } = await createStartedClients();
    const state = runtime.rooms.getPublicState(roomCode);
    const leaderIndex = auths.findIndex((auth) => auth.playerId === state.leaderId);
    expect((await emitAck(sockets[leaderIndex], "team:propose", {
      ...auths[leaderIndex], team: state.players.slice(0, state.teamSize).map((player) => player.id),
    })).ok).toBe(true);
    const voterIndexes = auths.map((_auth, index) => index).filter((index) => index !== leaderIndex);
    for (const index of voterIndexes.slice(0, -1)) {
      expect((await emitAck(sockets[index], "vote:submit", { ...auths[index], approved: false })).ok).toBe(true);
    }
    expect(runtime.rooms.getPublicState(roomCode).phase).toBe("vote");
    expect(runtime.rooms.getPublicState(roomCode).history).toEqual([]);
    const rejectedStates = sockets.map((client) => waitForNextRoomState(client, (next) =>
      next.phase === "proposalResult" && next.history.at(-1)?.rejections === 3,
    ));
    const nextTeamStates = sockets.map((client) => waitForNextRoomState(client, (next) =>
      next.phase === "team" && next.history.at(-1)?.rejections === 3,
    ));
    const lastVoter = voterIndexes.at(-1)!;
    expect((await emitAck(sockets[lastVoter], "vote:submit", { ...auths[lastVoter], approved: true })).ok).toBe(true);
    for (const result of await Promise.all(rejectedStates)) {
      expect(result.history.at(-1)).toMatchObject({ approvals: 2, rejections: 3, result: "fail" });
      expect(result.history.at(-1)?.voteDetails).toEqual([{ playerId: state.leaderId, approved: true }, ...voterIndexes.map((index, position) => ({ playerId: auths[index].playerId, approved: position === voterIndexes.length - 1 }))]);
      expect(result.leaderId).toBe(state.leaderId);
      expect(result.timer).toMatchObject({ kind: "proposalResult", durationMs: 100 });
      expect(result.speechOrder).toEqual([]);
    }
    for (const result of await Promise.all(nextTeamStates)) {
      expect(result.leaderId).toBe(auths[1].playerId);
      expect(result.speechOrder).toEqual([]);
      expect(result.timer).toMatchObject({ kind: "team", durationMs: 30_000 });
    }
  });

  it.each([5, 6, 7, 8, 9, 10])("passes %i-player proposals when objections do not exceed half of all players", async count => {
    const { sockets, auths, roomCode, trackers } = await createStartedClients(count);
    const leader = auths[0];
    const state = runtime.rooms.getPublicState(roomCode);
    expect((await emitAck(sockets[0], "team:propose", { ...leader, team: auths.slice(0, state.teamSize).map(auth => auth.playerId) })).ok).toBe(true);
    expect(runtime.rooms.getPublicState(roomCode).voteSubmitted).toEqual([leader.playerId]);
    expect((await emitAck(sockets[0], "vote:submit", { ...leader, approved: false })).ok).toBe(false);
    for (let index = 1; index < count; index++) {
      expect((await emitAck(sockets[index], "vote:submit", { ...auths[index], approved: index > Math.floor(count / 2) })).ok).toBe(true);
    }
    for (const result of await Promise.all(trackers.map(tracker => tracker.waitFor(next => next.phase === "mission")))) {
      expect(result.history.at(-1)).toMatchObject({ approvals: Math.ceil(count / 2), rejections: Math.floor(count / 2), result: "success" });
      expect(result.history.at(-1)?.voteDetails).toContainEqual({ playerId: leader.playerId, approved: true });
      expect(result.voteSubmitted).toHaveLength(count);
    }
  });

  it.each([false, true])("skips terminal speeches and broadcasts only appropriate public identities (failed=%s)", async failed => {
    const { sockets, auths, roomCode, trackers } = await createStartedClients();
    const evil = auths.find(auth => runtime.rooms.getPrivateState(roomCode, auth.playerId).side === "evil")!;
    for (let quest = 0; quest < 3; quest++) {
      const state = runtime.rooms.getPublicState(roomCode);
      const leaderIndex = auths.findIndex(auth => auth.playerId === state.leaderId);
      const team = [evil.playerId, ...auths.filter(auth => auth !== evil).map(auth => auth.playerId)].slice(0, state.teamSize);
      expect((await emitAck(sockets[leaderIndex], "team:propose", { ...auths[leaderIndex], team })).ok).toBe(true);
      for (const [index, auth] of auths.entries()) if (index !== leaderIndex) expect((await emitAck(sockets[index], "vote:submit", { ...auth, approved: true })).ok).toBe(true);
      for (const [index, auth] of auths.entries()) if (team.includes(auth.playerId)) expect((await emitAck(sockets[index], "mission:submit", { ...auth, failed: failed && auth === evil })).ok).toBe(true);
      if (quest < 2) {
        await trackers[0].waitFor(next => next.phase === "speech");
        await finishClientSpeeches(sockets, auths, roomCode);
      }
    }
    for (const state of await Promise.all(trackers.map(tracker => tracker.waitFor(next => next.phase === "assassin")))) {
      expect(state.speechOrder).toEqual([]);
      expect(state.winner).toBeNull();
      expect(state.timer).toMatchObject({ kind: "assassin", durationMs: 120_000 });
      expect(state.revealedRoles).toHaveLength(2);
      expect(state.revealedRoles.every(role => role.side === "evil")).toBe(true);
      expect(state.revealedRoles.some(role => role.role === "merlin")).toBe(false);
    }
    const assassinIndex = auths.findIndex(auth => runtime.rooms.getPrivateState(roomCode, auth.playerId).role === "assassin");
    const target = auths.find(auth => {
      const p = runtime.rooms.getPrivateState(roomCode, auth.playerId);
      return p.side === "good" && (failed ? p.role !== "merlin" : p.role === "merlin");
    })!;
    const observerIndex = (assassinIndex + 1) % auths.length;
    expect((await emitAck(sockets[observerIndex], "assassin:choose", { ...auths[observerIndex], targetId: target.playerId })).ok).toBe(false);
    expect((await emitAck(sockets[assassinIndex], "assassin:choose", { ...auths[assassinIndex], targetId: target.playerId })).ok).toBe(true);
    for (const state of await Promise.all(trackers.map(tracker => tracker.waitFor(next => next.phase === "result")))) {
      expect(state).toMatchObject({
        winner: "evil", timer: null,
        winnerDetails: { kind: failed ? "missionFailure" : "assassinHit", targetPlayerId: target.playerId },
      });
    }
  });

  it("broadcasts a good victory when the assassin explicitly leaves", async () => {
    const { sockets, auths, roomCode, trackers } = await createStartedClients();
    for (let quest = 0; quest < 3; quest += 1) {
      const state = runtime.rooms.getPublicState(roomCode);
      const leaderIndex = auths.findIndex((auth) => auth.playerId === state.leaderId);
      const team = state.players.slice(0, state.teamSize).map((player) => player.id);
      expect((await emitAck(sockets[leaderIndex], "team:propose", { ...auths[leaderIndex], team })).ok).toBe(true);
      for (const [index, auth] of auths.entries()) {
        if (index !== leaderIndex) expect((await emitAck(sockets[index], "vote:submit", { ...auth, approved: true })).ok).toBe(true);
      }
      for (const [index, auth] of auths.entries()) {
        if (team.includes(auth.playerId)) expect((await emitAck(sockets[index], "mission:submit", { ...auth, failed: false })).ok).toBe(true);
      }
      await trackers[0].waitFor(s => s.phase === (quest < 2 ? "speech" : "assassin"));
      if (quest < 2) await finishClientSpeeches(sockets, auths, roomCode);
    }
    const assassinIndex = auths.findIndex((auth) => runtime.rooms.getPrivateState(roomCode, auth.playerId).role === "assassin");
    const results = sockets.filter((_client, index) => index !== assassinIndex).map((client) =>
      waitForNextRoomState(client, (state) => state.phase === "result"),
    );

    expect((await emitAck(sockets[assassinIndex], "room:leave", auths[assassinIndex])).ok).toBe(true);

    for (const result of await Promise.all(results)) {
      expect(result).toMatchObject({ winner: "good", timer: null });
      expect(result.winnerReason).toContain("放弃刺杀");
    }
  });

  it.each(["disconnect", "leave"] as const)("resumes AI turns after a human leader's %s", async (action) => {
    const host = await connectClient();
    const observer = await connectClient();
    const hostStates = trackRoomStates(host);
    const hostAuth = authFrom(await emitAck(host, "room:create", { name: "Host", targetPlayerCount: 5 }));
    expect((await emitAck(host, "room:addAI", { ...hostAuth, count: 3 })).ok).toBe(true);
    const observerAuth = authFrom(await emitAck(observer, "room:join", { roomCode: hostAuth.roomCode, name: "Observer" }));
    expect((await emitAck(observer, "player:setReady", { ...observerAuth, ready: true })).ok).toBe(true);
    const random = vi.spyOn(Math, "random").mockReturnValue(0);
    try {
      expect((await emitAck(host, "room:start", hostAuth)).ok).toBe(true);
    } finally {
      random.mockRestore();
    }
    await hostStates.waitFor(state => state.phase === "team");
    expect(runtime.rooms.getRoom(hostAuth.roomCode)!.aiSimulating).toBeFalsy();
    expect(runtime.rooms.getRoom(hostAuth.roomCode)!.aiTimeout).toBeUndefined();
    const proposed = waitForNextRoomState(observer, (state) => state.phase === "vote", 3000);

    if (action === "disconnect") host.disconnect();
    else expect((await emitAck(host, "room:leave", hostAuth)).ok).toBe(true);

    const voteState = await proposed;
    expect(voteState.leaderId).not.toBe(hostAuth.playerId);
    expect(voteState.players.find((player) => player.id === voteState.leaderId)?.connected).toBe(true);
    expect(voteState.voteSubmitted).toContain(hostAuth.playerId);
  }, 8000);
});

async function createStartedClients(count = 5) {
  const sockets = await Promise.all(Array.from({ length: count }, () => connectClient()));
  const trackers = sockets.map(trackRoomStates);
  const hostAuth = authFrom(await emitAck(sockets[0], "room:create", { name: "Host", targetPlayerCount: count }));
  const auths = [hostAuth];
  for (let index = 1; index < sockets.length; index += 1) {
    const auth = authFrom(await emitAck(sockets[index], "room:join", { roomCode: hostAuth.roomCode, name: `P${index + 1}` }));
    auths.push(auth);
    expect((await emitAck(sockets[index], "player:setReady", { ...auth, ready: true })).ok).toBe(true);
  }
  const reveals = trackers.map(t => t.waitFor(s => s.phase === "reveal"));
  expect((await emitAck(sockets[0], "room:start", hostAuth)).ok).toBe(true);
  for (const reveal of await Promise.all(reveals)) {
    expect(reveal.revealedRoles).toEqual([]);
    expect(reveal.players.every(player => !("role" in player))).toBe(true);
    expect(reveal.players.every(player => !("servantVariant" in player))).toBe(true);
  }
  await Promise.all(trackers.map(t => t.waitFor(s => s.phase === "team")));
  expect(auths.map(auth => auth.playerId)).toContain(runtime.rooms.getPublicState(hostAuth.roomCode).leaderId);
  return { sockets, auths, roomCode: hostAuth.roomCode, trackers };
}

async function finishClientSpeeches(sockets: ClientSocket[], auths: Auth[], roomCode: string): Promise<void> {
  while (runtime.rooms.getPublicState(roomCode).phase === "speech") {
    const speakerId = runtime.rooms.getPublicState(roomCode).timer!.speakerId;
    const index = auths.findIndex(auth => auth.playerId === speakerId);
    expect((await emitAck(sockets[index], "speech:end", auths[index])).ok).toBe(true);
  }
}

async function connectClient(cookie?: string, auth?: { lean: 1 }): Promise<ClientSocket> {
  const client = createClient(serverUrl, {
    forceNew: true,
    auth,
    reconnection: false,
    transports: ["websocket"],
    ...(cookie ? { extraHeaders: { Cookie: cookie } } : {}),
  });
  clients.push(client);

  const hello = await new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out connecting test socket.")), 1000);
    client.once(auth ? "server:hello" : "connect", (reply?: unknown) => {
      clearTimeout(timer);
      resolve(reply);
    });
    client.once("connect_error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });

  if (auth) expect(hello).toMatchObject({ lean: true });
  return client;
}

function trackRoomStates(client: ClientSocket): {
  waitFor: (predicate: (state: PublicRoomState) => boolean, timeoutMs?: number) => Promise<PublicRoomState>;
} {
  const states: PublicRoomState[] = [];
  const waiters = new Set<{
    predicate: (state: PublicRoomState) => boolean;
    resolve: (state: PublicRoomState) => void;
    timer: NodeJS.Timeout;
  }>();

  client.on("room:state", (state: PublicRoomState) => {
    states.push(state);
    for (const waiter of [...waiters]) {
      if (!waiter.predicate(state)) continue;
      clearTimeout(waiter.timer);
      waiters.delete(waiter);
      waiter.resolve(state);
    }
  });

  return {
    waitFor(predicate, timeoutMs = 1000) {
      const existing = states.at(-1);
      if (existing && predicate(existing)) return Promise.resolve(existing);

      return new Promise<PublicRoomState>((resolve, reject) => {
        const waiter = {
          predicate,
          resolve,
          timer: setTimeout(() => {
            waiters.delete(waiter);
            reject(new Error("Timed out waiting for matching room state."));
          }, timeoutMs),
        };
        waiters.add(waiter);
      });
    },
  };
}

function emitAck(client: ClientSocket, event: string, payload: Record<string, unknown>): Promise<Ack> {
  return new Promise((resolve) => {
    client.emit(event, commandPayload(event, payload, runtime.rooms.getRoom(String(payload.roomCode))?.phaseId), resolve);
  });
}

function waitForNextRoomState(
  client: ClientSocket,
  predicate: (state: PublicRoomState) => boolean,
  timeoutMs = 1000,
): Promise<PublicRoomState> {
  return new Promise((resolve, reject) => {
    const onState = (state: PublicRoomState) => {
      if (!predicate(state)) return;
      clearTimeout(timer);
      client.off("room:state", onState);
      resolve(state);
    };
    const timer = setTimeout(() => {
      client.off("room:state", onState);
      reject(new Error("Timed out waiting for next room state."));
    }, timeoutMs);

    client.on("room:state", onState);
  });
}

function authFrom(ack: Ack): Auth {
  const { roomCode, playerId, sessionToken } = ack;
  if (!roomCode || !playerId || !sessionToken) throw new Error("Ack did not contain auth fields.");
  return { roomCode, playerId, sessionToken };
}
