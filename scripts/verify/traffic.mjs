// After building: node scripts/verify/traffic.mjs [directory containing dist and dist-server]
// Chrome CDP counts HTTP response bytes (including headers). WebSocket frame payloads
// are reported separately, without framing, TCP or TLS overhead. No request interception:
// routing through Playwright would turn off the browser cache.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { cp, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect } from "@playwright/test";

const build = resolve(process.argv[2] || ".");
const host = "127.0.0.1";
const secret = () => randomBytes(24).toString("base64url");
const code = secret();
const viewport = { width: 1366, height: 850 };
const errors = [];

async function freePorts() {
  const servers = [createServer(), createServer()];
  try {
    await Promise.all(servers.map(s => once(s.listen(0, host), "listening")));
    return servers.map(s => s.address().port);
  } finally {
    await Promise.all(servers.map(s => new Promise(done => s.close(done))));
  }
}

async function start(dir, port, adminPort) {
  // Give the server its own root so that it never loads the build's .env or database.
  await cp(join(build, "dist-server"), join(dir, "dist-server"), { recursive: true });
  await symlink(join(build, "dist"), join(dir, "dist"), "junction");
  await symlink(join(build, "node_modules"), join(dir, "node_modules"), "junction");
  await writeFile(join(dir, "package.json"), '{"type":"module"}');
  await writeFile(join(dir, "admin"), secret(), { mode: 0o600 });
  return spawn(process.execPath, ["dist-server/server/index.js"], {
    cwd: dir, stdio: ["ignore", "pipe", "inherit"],
    env: {
      HOST: host, PORT: String(port), APP_MODE: "lan", TAVERN_ROOMS: "0", PRIVATE_TABLE: "1",
      ROOM_STORE_PATH: join(dir, "rooms.sqlite"), GAME_ACCESS_CODE: code,
      ADMIN_FILE: join(dir, "admin"), ADMIN_ORIGIN: "http://" + host + ":" + adminPort,
      ADMIN_PEERS: host, ADMIN_PORT: String(adminPort), VOICE_REQUIRED: "false",
    },
  });
}

async function waitForServer(child, origin) {
  await new Promise((done, fail) => {
    const timeout = setTimeout(() => fail(Error("Test server startup timed out")), 10000);
    child.once("error", fail);
    child.once("exit", () => { clearTimeout(timeout); fail(Error("Test server stopped")); });
    child.stdout.setEncoding("utf8").on("data", text => {
      if (text.includes("Avalon server running")) { clearTimeout(timeout); done(); }
    });
  });
  assert.ok((await fetch(origin + "/healthz", { signal: AbortSignal.timeout(3000) })).ok);
}

const stats = () => ({ count: 0, bytes: 0 });
const direction = () => ({ text: stats(), binary: stats(), control: stats(), events: {} });
const fresh = () => ({ http: [], ws: { sent: direction(), received: direction() } });

function recordFrame(target, payload, acknowledgments) {
  // Count Socket.IO event/ack packets, including binary event descriptors.
  // Engine.IO probes, connection and keepalive packets are control traffic.
  const type = typeof payload !== "string" ? "binary" : /^4[2356]/.test(payload) ? "text" : "control";
  const bytes = Buffer.byteLength(payload);
  target[type].count++;
  target[type].bytes += bytes;
  if (type !== "text") return;
  // Only the Socket.IO event tag and a local correlation number. Track acks
  // separately to distinguish movement from periodic state reconciliation.
  const [, kind, id, name] = /^4([2356])(?:\d+-)?(\d*)\[(?:"([a-z]+:[a-zA-Z]+|m|g)")?/.exec(payload) ?? [];
  let tag = name || "other";
  if (kind === "3" || kind === "6") {
    tag = (acknowledgments.get(id) || "other") + ":ack";
    acknowledgments.delete(id);
  } else if (id) acknowledgments.set(id, tag);
  const event = target.events[tag] ??= stats();
  event.count++;
  event.bytes += bytes;
}

function summarize({ http, ws }) {
  const totals = () => ({ requests: 0, network: 0, zeroBytes: 0, bytes: 0 });
  const total = totals(), byType = {};
  for (const { type, bytes } of http) {
    for (const item of [total, byType[type] ??= totals()]) {
      item.requests++;
      item.bytes += bytes;
      item[bytes ? "network" : "zeroBytes"]++;
    }
  }
  const largest = http.filter(r => r.bytes > 0).sort((a, b) => b.bytes - a.bytes).slice(0, 15);
  return { ...total, byType, largest, ws };
}

async function client(browser, origin) {
  const page = await browser.newPage({ viewport });
  page.setDefaultTimeout(15000);
  const cdp = await page.context().newCDPSession(page);
  let sample = fresh(), lastChange = 0;
  const pending = new Map();
  function finish(id, bytes) {
    const item = pending.get(id);
    if (!item) return;
    pending.delete(id);
    item.bytes = bytes;
    lastChange = Date.now();
  }
  cdp.on("Network.requestWillBeSent", ({ requestId, request, type, redirectResponse }) => {
    if (redirectResponse) finish(requestId, redirectResponse.encodedDataLength);
    const url = new URL(request.url);
    if (url.origin !== origin || url.protocol !== "http:") return;
    const path = url.pathname; // Never save query strings, headers, forms or payloads.
    const row = { path, type: path.startsWith("/socket.io/") ? "Polling" : type, bytes: 0 };
    sample.http.push(row);
    pending.set(requestId, row);
  });
  cdp.on("Network.responseReceived", ({ requestId, response, type }) => {
    const row = pending.get(requestId);
    if (!row) return;
    if (row.type !== "Polling") row.type = type;
    if (response.status >= 400 && row.path !== "/favicon.ico") errors.push([response.status, row.path]);
  });
  cdp.on("Network.loadingFinished", e => finish(e.requestId, e.encodedDataLength));
  cdp.on("Network.loadingFailed", e => {
    if (pending.has(e.requestId)) errors.push(["failed request", pending.get(e.requestId).path]);
    finish(e.requestId, 0);
  });
  await cdp.send("Network.enable");
  // Allow the "validating" caption's font requests to finish before the gate
  // navigates away. On loopback Chrome can otherwise omit their terminal events.
  await cdp.send("Network.emulateNetworkConditionsByRule", {
    offline: false,
    matchedNetworkConditions: [{
      urlPattern: origin + "/api/access", latency: 180, downloadThroughput: -1, uploadThroughput: -1,
    }],
  });
  page.on("pageerror", () => errors.push("browser exception"));
  page.on("websocket", socket => {
    const acknowledgments = new Map();
    socket.on("framesent", ({ payload }) => recordFrame(sample.ws.sent, payload, acknowledgments));
    socket.on("framereceived", ({ payload }) => recordFrame(sample.ws.received, payload, acknowledgments));
  });
  async function visible3D(selector) {
    const canvas = page.locator(selector);
    await canvas.waitFor({ state: "visible" });
    assert.ok(await canvas.evaluate(el => {
      const gl = el.getContext("webgl2");
      return gl && !gl.isContextLost() && gl.drawingBufferWidth > 0 && gl.drawingBufferHeight > 0;
    }), "Live WebGL2 canvas required");
    await page.evaluate(() => globalThis.document.fonts.ready.then(() => true));
    lastChange = Date.now();
    await expect.poll(() => !pending.size && Date.now() - lastChange > 500, { timeout: 15000 }).toBe(true);
    assert.deepEqual(errors, []);
  }
  return {
    page,
    take() {
      const result = summarize(sample);
      sample = fresh();
      return result;
    },
    async open(name) {
      await page.goto(origin);
      await visible3D(".inn-picture canvas");
      await page.locator("#private-nickname").fill(name);
      try { await page.locator("#access-code").fill(code); }
      catch { throw Error("Failed to fill the test access field"); }
    },
    async submit() {
      await page.locator("#access-form button[type=submit]").click();
    },
    async table() {
      await page.locator(".player-card.is-self").waitFor({ state: "attached" });
      await expect(page.locator(".inn-stage")).toHaveAttribute("data-mode", "seat");
      await visible3D(".inn-room[data-world] .inn-world canvas");
    },
  };
}

async function measure(browser, origin) {
  const player = await client(browser, origin);
  await player.open("流量甲");
  const login = player.take();
  await player.submit();
  await player.table();
  const joinTable = player.take();
  await player.page.reload();
  await player.table();
  const reload = player.take();
  const guest = await client(browser, origin);
  await guest.open("流量乙");
  await guest.submit();
  await guest.table();
  const page = player.page;
  await page.bringToFront();
  await expect(page.locator(".inn-seat[data-player-id]")).toHaveCount(2);
  const snapshot = () => ({ player: player.take(), observer: guest.take() });
  snapshot();
  await delay(15000);
  const idle = snapshot();

  // Four seconds of movement. Hold two keys in sequence, then alternate floor clicks.
  const stage = page.locator(".inn-stage");
  const walker = guest.page.locator(".inn-roam [data-walker]");
  const rect = await stage.boundingBox();
  const start = performance.now();
  const until = ms => delay(Math.max(0, start + ms - performance.now()));
  for (const [i, key] of ["ArrowRight", "ArrowDown"].entries()) {
    await page.keyboard.down(key);
    await until(1000 * (i + 1));
    await page.keyboard.up(key);
  }
  await expect(walker).toHaveCount(1);
  const position = () => walker.evaluate(el => el.style.getPropertyValue("--walk-x"));
  const before = await position();
  for (const [i, fraction] of [.19, .81].entries()) {
    await page.mouse.click(rect.x + rect.width * fraction, rect.y + rect.height * .53);
    await until(3000 + i * 1000);
  }
  const walking = snapshot();
  assert.notEqual(await position(), before, "Click-to-walk must move the remote character");
  const applicationFrames = d => d.text.count + d.binary.count;
  assert.ok(applicationFrames(walking.player.ws.sent) && applicationFrames(walking.observer.ws.received));
  await page.keyboard.press("r");
  await expect(walker).toHaveCount(0);
  await delay(300);
  snapshot();
  const button = guest.page.locator('[data-action="ready"]');
  await button.click();
  await expect(button).toHaveText("取消准备");
  await expect(page.locator(".player-card.ready")).toHaveCount(1);
  await delay(500);
  const ready = snapshot();
  assert.deepEqual(errors, []);
  return { chrome: browser.version(), viewport, login, joinTable, reload, idle, walking, ready };
}

for (const path of ["dist/access.html", "dist-server/server/index.js", "node_modules"]) {
  assert.ok(existsSync(join(build, path)), "Missing " + path + " in build directory");
}
const dir = await mkdtemp(join(tmpdir(), "avalon-traffic-"));
let browser, child;
try {
  const [port, adminPort] = await freePorts();
  const origin = "http://" + host + ":" + port;
  child = await start(dir, port, adminPort);
  await waitForServer(child, origin);
  browser = await chromium.launch({ channel: "chrome" });
  console.log(JSON.stringify(await measure(browser, origin), null, 2));
} finally {
  await browser?.close();
  if (child?.pid && child.exitCode === null && child.signalCode === null) {
    const closed = once(child, "exit");
    child.kill("SIGTERM");
    await closed;
  }
  await rm(dir, { recursive: true, force: true });
}
