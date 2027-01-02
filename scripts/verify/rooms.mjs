// After npm run build: node scripts/verify/rooms.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { io } from "socket.io-client";
import { tsImport } from "tsx/esm/api";

const { commandPayload } = await tsImport("../../tests/helpers/commands.ts", import.meta.url);
const { restoreView } = await tsImport("../../src/shared/tableFrame.ts", import.meta.url);
const { BAR, toUnit } = await tsImport("../../src/shared/floorPlan.ts", import.meta.url);
const { encodeWalk } = await tsImport("../../src/shared/walkPlan.ts", import.meta.url);
const host = "127.0.0.1";
const listeners = [createServer(), createServer()];
await Promise.all(listeners.map(server => once(server.listen(0, host), "listening")));
const [port, admin] = listeners.map(server => server.address().port);
await Promise.all(listeners.map(server => new Promise(resolve => server.close(resolve))));
const origin = `http://${host}:${port}`;
const adminOrigin = `http://${host}:${admin}`;
const password = randomBytes(24).toString("hex");
const dir = await mkdtemp(join(tmpdir(), "avalon-rooms-"));
const clients = [];
let child;

async function until(predicate, label) {
  const deadline = Date.now() + 5000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, "Timed out waiting for " + label);
    await delay(20);
  }
}

async function connect(client) {
  const socket = client.socket = io(origin, {
    transports: ["websocket"], auth: { lean: 1 }, forceNew: true, reconnection: false,
    extraHeaders: { Cookie: client.cookie, Origin: origin },
  });
  client.view = null;
  socket.on("room:frame", frame => {
    client.view = restoreView(frame, client.view?.room, client.view?.personal);
    if (!client.view || (client.auth && (client.view.room.roomCode !== client.auth.roomCode ||
        client.view.personal.playerId !== client.auth.playerId))) client.invalidFrame = true;
  });
  socket.on("table:scene", () => client.pours++);
  socket.on("room:dissolved", () => client.dissolved = true);
  await once(socket, "server:hello", { signal: AbortSignal.timeout(5000) });
}

function send(client, event, payload = {}) {
  return client.socket.timeout(4000).emitWithAck(event, commandPayload(event, payload, client.view?.room.phaseId));
}

async function ok(client, event, payload = client.auth) {
  const reply = await send(client, event, payload);
  assert.equal(reply.ok, true, event + " " + reply.error);
  return reply;
}

try {
  await writeFile(join(dir, "admin"), password, { mode: 0o600 });
  child = spawn(process.execPath, ["dist-server/server/index.js"], {
    stdio: ["ignore", "pipe", "inherit"],
    env: {
      APP_MODE: "lan", HOST: host, PORT: String(port), PRIVATE_TABLE: "1", TAVERN_ROOMS: "1",
      ROOM_STORE_PATH: join(dir, "rooms.sqlite"), PASSWORD_FILE: "", GAME_ACCESS_CODE: randomBytes(24).toString("hex"),
      ADMIN_FILE: join(dir, "admin"), ADMIN_ORIGIN: adminOrigin, ADMIN_PORT: String(admin),
      ADMIN_PEERS: host, ADMIN_SOCKET: "", EDGE_FILE: "", ALLOW_SHORT_INTRANET_ADMIN: "0", PUBLIC_ORIGIN: "",
      TRUST_PROXY_CIDRS: "loopback", VOICE_REQUIRED: "false", LIVEKIT_URL: "", LIVEKIT_API_KEY: "", LIVEKIT_API_SECRET: "",
    },
  });
  let output = "";
  child.stdout.on("data", chunk => output += chunk);
  await until(() => output.includes("Avalon server running"), "local game server");
  assert.equal((await fetch(origin + "/socket.io/?EIO=4&transport=polling")).status, 403);
  const login = await fetch(adminOrigin + "/admin/login", {
    method: "POST", headers: { Origin: adminOrigin, "Content-Type": "application/json" }, body: JSON.stringify({ password }),
  });
  assert.equal(login.status, 200);
  const headers = { Cookie: login.headers.get("set-cookie").split(";")[0] };
  const status = async () => (await fetch(adminOrigin + "/admin/status", { headers })).json();
  for (let i = 0; i < 10; i++) {
    const response = await fetch(origin + "/");
    assert.equal(response.status, 200);
    assert.match(await response.text(), /data-tavern-rooms="1"/);
    const header = response.headers.get("set-cookie");
    assert.match(header, /^awalong-access=.*HttpOnly/i);
    const client = { cookie: header.split(";")[0], pours: 0 };
    clients.push(client);
    await connect(client);
    assert.equal(client.view, null);
  }
  assert.equal(new Set(clients.map(c => c.cookie)).size, 10);
  assert.equal((await status()).seats, 0);
  const a = clients.slice(0, 5), b = clients.slice(5);
  for (const seats of [a, b]) {
    for (const [i, seat] of seats.entries()) {
      const name = "酒客" + i;
      if (i === 1) assert.equal((await send(seat, "room:join", { name, roomCode: "A1CA10" })).ok, false);
      const { roomCode, playerId, sessionToken } = i === 0
        ? await ok(seat, "room:create", { name, targetPlayerCount: 5 })
        : await ok(seat, "room:join", { name, roomCode: seats[0].auth.roomCode.toLowerCase() });
      assert.match(roomCode, /^[A-F0-9]{8}$/);
      seat.auth = { roomCode, playerId, sessionToken };
      assert.equal(roomCode, seats[0].auth.roomCode);
      assert.equal(seat.view.room.roomCode, roomCode);
      assert.equal(seat.view.personal.playerId, playerId);
      if (i) await ok(seat, "player:setReady", { ...seat.auth, ready: true });
    }
  }
  assert.equal((await status()).seats, 10);
  assert.notEqual(a[0].auth.roomCode, b[0].auth.roomCode);
  const head = { x:.4, y:.15, z:3.1, yaw:.3, pitch:0, wave:0, mouth:0 };
  const seen = new Map();
  for (const c of clients) c.socket.on("table:head", event => seen.set(c,event));
  a[0].socket.emit("h", head);
  await until(() => seen.size >= 4, "seated pose at own table");
  assert.equal(seen.size,4);
  for (const c of a.slice(1)) assert.deepEqual(seen.get(c), { playerId:a[0].auth.playerId, pose:head });
  seen.clear();
  assert.equal((await send(a[0], "room:restart", { ...a[0].auth, roomCode: b[0].auth.roomCode })).ok, false);
  await ok(a[1], "m", encodeWalk({ ...toUnit(BAR.west, BAR.front + .5), jump: false, seated: false }));
  await ok(a[1], "s", { op: "pour", pour: 3 });
  await Promise.all([a[0], b[0]].map(c => ok(c, "room:start")));
  await until(() => clients.every(c => c.view.room.night?.step === "peek"), "two opening nights");
  a[0].socket.emit("h",head);
  await delay(120);
  assert.equal(seen.size,0,"no head broadcasts during the night");
  assert.ok(a.every(c => c.pours === 1) && b.every(c => !c.pours));
  await Promise.all(a.map(c => ok(c, "night:act", { ...c.auth, action: "peek" })));
  await until(() => a.every(c => c.view.room.night.step === "bow"), "first table to lower heads");
  const role = a[1].view.personal.role;
  assert.ok(role);
  a[1].socket.disconnect();
  await until(() => a[0].view.room.night.paused, "disconnected seat");
  assert.ok(b.every(c => c.view.room.night.step === "peek" && !c.view.room.night.paused));
  await connect(a[1]);
  await ok(a[1], "room:rejoin");
  await until(() => a.every(c => c.view && !c.view.room.night.paused), "resumed seats");
  assert.equal(a[1].view.personal.role, role);
  await ok(a[0], "room:dissolve");
  await until(() => a.every(c => c.dissolved), "first table to close");
  await Promise.all(b.map(c => ok(c, "clock:sync", {})));
  assert.ok(b.every(c => !c.dissolved && c.view.room.night.step === "peek"));
  assert.ok(clients.every(c => !c.invalidFrame));
  assert.equal((await status()).seats, 5);
  console.log("PASS guest entry, cookie enforcement, two 5-player rooms, isolated drinks, nights, reconnect and dissolution");
} finally {
  for (const c of clients) c.socket?.disconnect();
  if (child && child.exitCode === null && child.signalCode === null) {
    const done = once(child, "exit");
    child.kill("SIGTERM");
    await done;
  }
  await rm(dir, { recursive: true, force: true });
}
