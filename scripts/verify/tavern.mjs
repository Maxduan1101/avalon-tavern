// After npm run build: node scripts/verify/tavern.mjs
// Uses Playwright Chromium (npx playwright install chromium) or installed Chrome.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect } from "@playwright/test";
import { tsImport } from "tsx/esm/api";

const { SPAN, DISCS, GIRTH } = await tsImport("../../src/shared/floorPlan.ts", import.meta.url);
const host = "127.0.0.1";
const secret = () => randomBytes(24).toString("base64url");
const code = secret();
const errors = [];

async function freePorts() {
  const listeners = [createServer(), createServer()];
  try {
    await Promise.all(listeners.map(server => once(server.listen(0, host), "listening")));
    return listeners.map(server => server.address().port);
  } finally {
    await Promise.all(listeners.map(server => new Promise(resolve => server.close(resolve))));
  }
}

function start(dir, port, adminPort) {
  // Explicit overrides keep local .env files, admin sockets and saved tables out of the test.
  const child = spawn(process.execPath, ["dist-server/server/index.js"], {
    stdio: ["ignore", "pipe", "inherit"],
    env: {
      ...process.env, HOST: host, PORT: String(port), APP_MODE: "lan", TAVERN_ROOMS: "0", PRIVATE_TABLE: "1",
      ROOM_STORE_PATH: join(dir, "rooms.sqlite"), GAME_ACCESS_CODE: code, PASSWORD_FILE: "",
      ADMIN_FILE: join(dir, "admin"), ADMIN_ORIGIN: `http://${host}:${adminPort}`,
      ADMIN_PEERS: host, ADMIN_PORT: String(adminPort), ADMIN_SOCKET: "", EDGE_FILE: "",
      ALLOW_SHORT_INTRANET_ADMIN: "0", PUBLIC_ORIGIN: "", TRUST_PROXY_CIDRS: "loopback",
      VOICE_REQUIRED: "false", LIVEKIT_URL: "", LIVEKIT_API_KEY: "", LIVEKIT_API_SECRET: "",
    },
  });
  return child;
}

async function waitForServer(child, origin) {
  // Wait for *our* child to bind before making requests, even if another process raced the port.
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error("Timed out starting the built server")), 10_000);
    child.once("error", reject);
    child.once("exit", () => { clearTimeout(timeout); reject(Error("Test server stopped during startup")); });
    child.stdout.setEncoding("utf8").on("data", text => {
      if (text.includes("Avalon server running")) { clearTimeout(timeout); resolve(); }
    });
  });
  assert.ok((await fetch(origin + "/healthz", { signal: AbortSignal.timeout(3000) })).ok);
}

// Five independent browser caches download Chinese font subsets from a single IP.
// Pace only those assets, keeping the production traffic limits and real network requests.
let nextFont = 0;
async function paceFonts(route) {
  const due = Math.max(Date.now(), nextFont);
  nextFont = due + 45;
  if (due > Date.now()) await delay(due - Date.now());
  await route.continue();
}

const seat = (viewer, player) => viewer.page.locator(`.inn-seat[data-player-id="${player.id}"]`);
const action = (peer, name) => peer.page.locator(`[data-action="${name}"]`);
const activate = (peer, target) => peer.mobile ? target.tap() : target.click();
const act = (peer, name) => activate(peer, action(peer, name));
const spritePosition = choice => choice.locator(".inn-art").evaluate(el => globalThis.getComputedStyle(el).backgroundPosition);
const world = peer => peer.page.locator(".inn-room[data-world] .inn-world canvas");
const stageOf = peer => peer.page.locator(".inn-stage");
const camera = (peer, name) => activate(peer, peer.page.locator(`[data-camera="${name}"]`));

// From the chair the camera is first-person, so most seats are out of frame.
// The raised camera frames the whole table and keeps every seat selectable.
async function overview(peer) {
  if (await stageOf(peer).getAttribute("data-mode") !== "overview") await camera(peer, "minus");
  await expect(stageOf(peer)).toHaveAttribute("data-mode", "overview");
}

async function backToChair(peer) {
  await camera(peer, "reset");
  await expect(stageOf(peer)).toHaveAttribute("data-mode", "seat");
}

async function enter(browser, origin, index, avatar) {
  const mobile = index % 2 === 1;
  const context = await browser.newContext({
    isMobile: mobile, hasTouch: mobile,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 850 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  const name = `酒客${index + 1}`;
  const peer = { mobile, page, name, avatar };
  page.on("pageerror", error => errors.push(`${name}: ${error.message}`));
  page.on("response", res => {
    const path = new URL(res.url()).pathname;
    if (res.status() >= 400 && path !== "/favicon.ico") errors.push(`${name}: HTTP ${res.status()} ${path}`);
  });
  // The last position this browser sent. Every other screen has to end up there.
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => {
    const packet = /^42\d*\["m",(\[[^\]]*\])/.exec(String(payload));
    if (packet) peer.sent = JSON.parse(packet[1]);
  }));
  await page.route("**/*.woff2", paceFonts);
  await page.goto(origin);
  const choice = page.locator(`#access-form [data-avatar="${avatar}"]`);
  await activate(peer, choice);
  await expect(choice).toHaveAttribute("aria-pressed", "true");
  const position = await spritePosition(choice);
  await page.locator("#private-nickname").fill(name);
  await page.locator("#access-code").fill(code);
  await activate(peer, page.locator("#access-form button[type=submit]"));
  const mine = page.locator(".inn-seat[data-player-id]").filter({ hasText: name });
  // Your own seat is behind the first-person camera, so it is attached but not shown.
  await expect(mine).toBeAttached({ timeout: 15_000 });
  return Object.assign(peer, { position, id: await mine.getAttribute("data-player-id") });
}

// Both fingers must change the distance before the camera decides how far to pull back.
async function pinchOverview(peer) {
  const stage = stageOf(peer);
  const box = await stage.boundingBox();
  const session = await peer.page.context().newCDPSession(peer.page);
  const touch = (type, spread) => session.send("Input.dispatchTouchEvent", {
    type, touchPoints: spread ? [1, -1].map((sign, id) => ({
      id: id + 1, x: box.x + box.width * (.5 + sign * spread), y: box.y + box.height * .31,
    })) : [],
  });
  try {
    await touch("touchStart", .28);
    await touch("touchMove", .18);
    await touch("touchMove", .10);
    await touch("touchEnd", 0);
    await expect(stage).toHaveAttribute("data-mode", "overview");
    await expect(seat(peer, peer)).toBeVisible();
    await expect(peer.page.locator(".inn-stage[data-roaming]")).toHaveCount(0);
    await backToChair(peer);
  } finally { await session.detach(); }
}

async function checkSeats(peers) {
  assert.equal(new Set(peers.map(peer => peer.id)).size, 5);
  assert.equal(new Set(peers.map(peer => peer.position)).size, 5);
  for (const viewer of peers) {
    await expect(world(viewer)).toBeVisible({ timeout: 15_000 });
    await expect(viewer.page.locator(".inn-room[data-flat]")).toHaveCount(0);
    await expect(stageOf(viewer)).toHaveAttribute("data-mode", "seat");
    await expect(seat(viewer, viewer)).toBeHidden();
    await expect(viewer.page.locator(".inn-seat[data-player-id]:visible").first()).toBeVisible();
    if (viewer.mobile) await pinchOverview(viewer);
    await overview(viewer);
    await expect(viewer.page.locator(".inn-seat[data-player-id]")).toHaveCount(5);
    await expect(viewer.page.locator(".inn-tricks button")).toHaveText(["跳跃", "回座", "全桌"]);
    for (const player of peers) {
      const card = seat(viewer, player);
      await expect(card).toContainText(player.name);
      const art = card.locator(".inn-body > .inn-actor[data-actor] > .inn-art");
      await expect(art).toBeVisible();
      await expect(art).toHaveCSS("background-position", player.position);
      if (player.avatar === "twin") await expect(art).toHaveClass(/\bmiku-art\b/);
    }
  }
  const guest = peers[1];
  await act(guest, "ready");
  await expect(action(guest, "ready")).toHaveText("取消准备");
  await act(guest, "wardrobe");
  const fumo = guest.page.locator(".inn-wardrobe [data-avatar=ice]");
  const newPosition = await spritePosition(fumo);
  assert.notEqual(newPosition, guest.position);
  await activate(guest, fumo);
  await expect(fumo).toBeHidden();
  await expect(seat(peers[0], guest).locator(".inn-art")).toHaveCSS("background-position", newPosition);
  await guest.page.reload();
  await expect(action(guest, "ready")).toHaveText("取消准备");
  await expect(world(guest)).toBeVisible({ timeout: 15_000 });
  await overview(guest);
  for (const viewer of peers) {
    const changed = seat(viewer, guest).locator(".player-card.ready .inn-art");
    await expect(changed).toHaveClass(/\bfumo-art\b/);
    await expect(changed).toHaveCSS("background-position", newPosition);
  }
  for (const peer of peers) await backToChair(peer);
}

async function tapStick(peer, dx, dy) {
  const stick = peer.page.locator("[data-stick]");
  const {width,height} = await stick.boundingBox();
  const position = { x:width*(.5+dx*.37), y:height*(.5+dy*.37) };
  if (peer.mobile) await stick.tap({position});
  else await stick.click({position});
}

const coordinates = pawn => pawn.evaluate(el =>
  ["x","y"].map(axis => parseFloat(el.style.getPropertyValue("--walk-"+axis))));

// The 3D view draws the walker itself, so compare each remote screen with the
// last position that left the walker's browser.
async function checkConvergence(peer, walker) {
  await expect.poll(async () => {
    const [x, y] = await coordinates(walker);
    return Math.hypot(x - peer.sent[0]/1000, y - peer.sent[1]/1000);
  }).toBeLessThan(.0015);
}

async function press(session, peer, selector, hold) {
  const box = await peer.page.locator(selector).boundingBox();
  const point = { id: 2, x: box.x + box.width/2, y: box.y + box.height/2 };
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [...hold, point] });
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [point] });
}

// Push sideways, away from the table, until `during` is done.
async function strafe(peer, during) {
  const { page, mobile } = peer;
  if (!mobile) {
    await page.keyboard.down("ArrowLeft");
    try { await during(() => page.keyboard.press("Space")); }
    finally { await page.keyboard.up("ArrowLeft"); }
    return;
  }
  const session = await page.context().newCDPSession(page);
  const box = await page.locator("[data-stick]").boundingBox();
  const center = { id: 1, x: box.x + box.width/2, y: box.y + box.height/2 };
  const thumb = { ...center, x: center.x - box.width*.37 };
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [center] });
  await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [thumb] });
  try { await during(() => press(session, peer, "[data-move=jump]", [thumb])); }
  finally {
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await session.detach();
  }
}

async function sit(peer, viewer) {
  if (peer.mobile) await peer.page.locator("[data-move=sit]").tap();
  else await peer.page.keyboard.press("r");
  await expect(peer.page.locator(".inn-stage[data-roaming]")).toHaveCount(0);
  await expect(viewer.page.locator(`.inn-pawn[data-walker="${peer.id}"]`)).toHaveCount(0);
  await expect(seat(viewer, peer).locator(".inn-body.inn-away")).toHaveCount(0);
  await expect(stageOf(peer), "Sitting down must bring the camera back to the chair").toHaveAttribute("data-mode", /^(seat|overview)$/);
}

// Exercise the actual multi-touch browser path, including lifting the jump
// finger first. The joystick must retain capture until its own finger lifts.
async function checkStick(peer, viewer) {
  const page = peer.page;
  await page.bringToFront();
  const stick = page.locator("[data-stick]");
  await stick.scrollIntoViewIfNeeded();
  const rect = await stick.boundingBox();
  const jump = await page.locator("[data-move=jump]").boundingBox();
  const pivot = {id:1,x:rect.x+rect.width/2,y:rect.y+rect.height/2};
  const point = {id:1,x:pivot.x+19,y:pivot.y-31};
  const second = {id:2,x:jump.x+jump.width/2,y:jump.y+jump.height/2};
  const session = await page.context().newCDPSession(page);
  const touch = (type,...touchPoints) => session.send("Input.dispatchTouchEvent",{type,touchPoints});
  const walker = viewer.page.locator(`[data-walker="${peer.id}"]`);
  await touch("touchStart",pivot);
  await expect(page.locator(".inn-stage[data-roaming]")).toHaveCount(0);
  await touch("touchMove",point);
  await expect(walker).toBeAttached();
  const vector = await stick.evaluate(el => ["x","y"].map(axis => parseFloat(el.style.getPropertyValue("--stick-"+axis))));
  assert.ok(Math.abs(vector[0]/vector[1]+19/31)<.05);
  await touch("touchStart",point,second);
  await expect(walker.locator(".inn-leap.inn-hop")).toBeAttached();
  await touch("touchEnd",second);
  await touch("touchMove",{...point,x:pivot.x-65});
  await expect.poll(() => stick.evaluate(el => parseFloat(el.style.getPropertyValue("--stick-x")))).toBeLessThan(-15);
  await touch("touchEnd");
  await expect(stick).not.toHaveAttribute("data-active","");
  await checkConvergence(peer, walker);
  await sit(peer, viewer);
  await session.detach();
}

async function checkMotion(peer, viewer) {
  await overview(viewer);
  await peer.page.bringToFront();
  await backToChair(peer); // Standing up from first person hands over to the follow camera.
  const walker = viewer.page.locator(`.inn-roam .inn-pawn[data-walker="${peer.id}"]`);
  const home = peer.sent ? [...peer.sent] : null;
  await strafe(peer, async jump => {
    await expect(peer.page.locator(".inn-stage[data-roaming]")).toBeVisible();
    await expect(stageOf(peer)).toHaveAttribute("data-mode", "follow");
    await expect(walker).toBeAttached();
    await expect(walker).toContainText(peer.name);
    const start = await coordinates(walker);
    await expect.poll(async () => {
      const [x, y] = await coordinates(walker);
      return Math.hypot(x - start[0], y - start[1]);
    }).toBeGreaterThan(.05);
    await jump();
    await expect(walker.locator(".inn-leap.inn-hop")).toBeAttached();
  });
  assert.notDeepEqual(peer.sent, home);
  await checkConvergence(peer, walker);
  await sit(peer, viewer);
}

async function checkWorld(peers) {
  const mobile = peers[3];
  await mobile.page.bringToFront();
  const follow = mobile.page.locator("[data-camera=follow]");
  await follow.tap();
  await expect(stageOf(mobile)).toHaveAttribute("data-mode", "overview");
  await expect(follow).toHaveAttribute("aria-pressed", "true");
  const { width, height } = await stageOf(mobile).boundingBox();
  await stageOf(mobile).tap({ position: { x: width * .6, y: height * .5 } });
  const walker = peers[0].page.locator(`.inn-pawn[data-walker="${mobile.id}"]`);
  await expect(walker).toBeAttached();
  // A tap on the table walks around it and stops at the chair envelope.
  const rim = (DISCS[0].r + GIRTH) / SPAN;
  await expect.poll(async () => {
    const [x, y] = await coordinates(walker);
    return Math.abs(Math.hypot(x - .5, y - .5) - rim);
  }).toBeLessThan(.012);
  await checkConvergence(mobile, walker);
  await sit(mobile, peers[0]);
  await mobile.page.locator("[data-camera=reset]").tap();
  await expect(stageOf(mobile)).toHaveAttribute("data-mode", "seat");
  await expect(follow).toHaveAttribute("aria-pressed", "false");
}

// Mix on an actual phone-sized canvas. The first rack position and the glass are
// screen-space targets inside the stage, even when the canvas extends behind the HUD.
async function checkCounter(peer, viewer) {
  const { page } = peer;
  await page.bringToFront();
  const stage = stageOf(peer), prompt = stage.locator(".inn-use");
  await activate(peer, stage.locator("[data-bar]"));
  await expect(stage).toHaveAttribute("data-mode", "mix", { timeout: 25000 });
  await expect(prompt).toContainText("0/3");
  const rect = await stage.boundingBox();
  const tap = (x,y) => page.touchscreen.tap(rect.x + rect.width*x, rect.y + rect.height*y);
  await delay(1000);
  for (let n=1;n<=3;n++) {
    // Take the blue bottle from the cabinet, then use the front rack twice.
    if (n === 1) await tap(.513, .3);
    else await tap(.11, .49);
    await expect(prompt).toContainText(n === 1 ? "湖水蓝酿" : "琥珀麦酒");
    await tap(.5,.63);
    await expect(prompt).toContainText(n===3 ? "端起酒杯" : n + "/3");
    await expect(prompt).not.toContainText("倒酒中");
  }
  await activate(peer,prompt);
  await expect(stage).toHaveAttribute("data-mode", "follow");
  await expect(prompt).toContainText("4 口");
  await activate(peer,prompt);
  await expect(prompt).toContainText("3 口");
  await sit(peer,viewer);
  await expect(prompt).toContainText("3 口");
}

// The opening night waits for every player. Press whatever the raven asks for
// on each screen until the leader may pick a team.
async function checkNight(peers) {
  const pressed = { peek: new Set(), bow: new Set(), rise: new Set(), lower: new Set() };
  const phase = peer => peer.page.locator(".inn-room").getAttribute("data-phase");
  for (const peer of peers) await expect(peer.page.locator(".inn-room")).toHaveAttribute("data-phase", "reveal");
  const reader = peers[0];
  await expect(reader.page.locator(".night-ritual [data-action=peek]")).toBeEnabled();
  await reader.page.keyboard.down("Space");
  try {
    await expect(reader.page.locator(".night-ritual [data-action=peek]")).toBeDisabled();
    await expect(reader.page.locator(".inn-stage[data-roaming]")).toHaveCount(0);
    pressed.peek.add(reader.id);
  } finally { await reader.page.keyboard.up("Space"); }
  const deadline = Date.now() + 90_000;
  await Promise.all(peers.map(async peer => {
    while (await phase(peer) === "reveal") {
      assert.ok(Date.now() < deadline, "The opening night did not finish");
      for (const name of Object.keys(pressed)) {
        const button = peer.page.locator(`.night-ritual [data-action="${name}"]:enabled`);
        if (!await button.count()) continue;
        try {
          if (peer.mobile) await button.tap({ timeout: 1500 });
          else await button.click({ timeout: 1500 });
          pressed[name].add(peer.id);
        } catch (error) {
          // The step may close while the pointer is on its way.
          if (await button.count()) throw error;
        }
      }
      await delay(100);
    }
    await expect(peer.page.locator(".inn-room")).toHaveAttribute("data-phase", "team");
  }));
  assert.equal(pressed.peek.size, 5, "Every player looks at their card");
  assert.equal(pressed.bow.size, 5, "Every player lowers their head");
  // A fresh table uses the standard five-player cast: the evil pair, Merlin and Percival rise;
  // the single villager has nothing to be shown (the two-villager "kin" step only fits six or more).
  assert.equal(pressed.rise.size, 4, "The raven calls everyone with something to see");
  assert.ok(pressed.lower.size > 0, "A raised head can be lowered again");
}

async function checkWithdrawal(peers) {
  for (const peer of peers.slice(2)) await act(peer, "ready");
  await act(peers[0], "start");
  await checkNight(peers);
  // Any seat can be the leader.
  const leader = await Promise.any(peers.map(async peer => {
    await action(peer, "propose").waitFor({ state: "visible", timeout: 12_000 });
    return peer;
  }));
  const voter = peers.find(peer => peer !== leader);
  await overview(leader);
  const cards = leader.page.locator(".player-card[role=button]");
  await tapStick(voter, .2, -.87);
  const pawn = leader.page.locator(`.inn-pawn[data-walker="${voter.id}"]`);
  await expect(pawn).toBeAttached();
  const chair = seat(leader, voter).locator(".player-card[role=button]");
  await activate(leader, chair);
  await expect(chair).toHaveAttribute("aria-pressed", "true");
  await expect(pawn).toBeAttached();
  await activate(voter, voter.page.locator("[data-move=sit]"));
  await expect(pawn).toHaveCount(0);
  async function propose(first) {
    await expect(cards).toHaveCount(5);
    // A recalled proposal may prefill the leader's draft. Select a different pair.
    for (const selected of [false, true]) {
      for (let i = 0; i < 5; i++) {
        if ((i === first || i === first + 1) !== selected) continue;
        const card = cards.nth(i);
        if (await card.getAttribute("aria-pressed") !== String(selected)) await activate(leader, card);
        await expect(card).toHaveAttribute("aria-pressed", String(selected));
      }
    }
    const team = await leader.page.locator(".player-card[aria-pressed=true]").evaluateAll(
      selected => selected.map(card => card.dataset.playerId),
    );
    assert.equal(team.length, 2);
    await act(leader, "propose");
    for (const peer of peers) await expect(action(peer, "vote-yes")).toBeVisible();
    return team;
  }
  const original = await propose(0);
  await expect(action(voter, "withdraw")).toBeHidden();
  await act(voter, "vote-no");
  await expect(action(voter, "vote-no")).toBeHidden();
  await act(leader, "vote-yes");
  await expect(action(leader, "vote-yes")).toBeHidden();
  await act(leader, "withdraw");
  await expect(action(leader, "propose")).toBeVisible();
  for (const peer of peers) {
    await expect(peer.page.locator(".inn-room")).toHaveAttribute("data-phase", "team");
    await expect(action(peer, "vote-yes")).toBeHidden();
  }
  for (const id of original) {
    await expect(leader.page.locator(`.player-card[data-player-id="${id}"]`)).toHaveAttribute("aria-pressed", "true");
  }
  const replacement = await propose(2);
  for (const peer of peers) await act(peer, "vote-yes");
  await expect(action(leader, "withdraw")).toBeHidden();
  for (const peer of peers) {
    await expect(peer.page.locator(".inn-room")).toHaveAttribute("data-phase", "mission");
    await expect(action(peer, "mission-success")).toBeVisible({ visible: replacement.includes(peer.id) });
  }
}

assert.ok(existsSync("dist/access.html") && existsSync("dist-server/server/index.js"), "Run npm run build first");
const dir = await mkdtemp(join(tmpdir(), "avalon-tavern-"));
let browser, child;
try {
  const [port, adminPort] = await freePorts();
  const origin = `http://${host}:${port}`;
  await writeFile(join(dir, "admin"), secret(), { mode: 0o600 });
  child = start(dir, port, adminPort);
  await waitForServer(child, origin);
  browser = await chromium.launch({ channel: existsSync(chromium.executablePath()) ? "chromium" : "chrome" });
  const peers = [];
  for (const avatar of ["moss", "kid", "bun", "phone", "twin"]) {
    peers.push(await enter(browser, origin, peers.length, avatar));
  }
  await checkSeats(peers);
  console.log("5 browser sessions with 3D canvases, desktop and touch seating, avatar change and ready status after reload PASS");
  await checkMotion(peers[0], peers[1]);
  await checkMotion(peers[1], peers[0]);
  console.log("Remote movement, jumping and sitting PASS");
  await checkStick(peers[1],peers[0]);
  console.log("Analog drag, two-finger jump, release and remote convergence PASS");
  await checkWorld(peers);
  console.log("Tap to walk, follow camera and reset PASS");
  await checkCounter(peers[1], peers[0]);
  console.log("Touch bottle selection, three pours, carrying and sipping PASS");
  await checkWithdrawal(peers);
  // Loss of the WebGL context must leave the same table and mission controls usable.
  const participant = await Promise.any(peers.map(async peer => {
    await action(peer, "mission-success").waitFor({ state: "visible" });
    return peer;
  }));
  await world(participant).evaluate(canvas => {
    const gl = canvas.getContext("webgl2");
    gl.getExtension("WEBGL_lose_context").loseContext();
  });
  await expect(participant.page.locator(".inn-room[data-flat]")).toBeVisible();
  await expect(seat(participant, participant)).toBeVisible();
  await expect(action(participant, "mission-success")).toBeEnabled();
  console.log("WebGL loss falls back to the same playable mission PASS");
  assert.deepEqual(errors, []);
  console.log("Opening night, selection while walking, partial vote, withdrawal, replacement team, fresh vote and mission PASS");
} catch (error) {
  if (errors.length) console.error(errors);
  throw error;
} finally {
  await browser?.close();
  if (child?.pid && child.exitCode === null && child.signalCode === null) {
    const closed = once(child, "exit");
    child.kill("SIGTERM");
    await closed;
  }
  await rm(dir, { recursive: true, force: true });
}
