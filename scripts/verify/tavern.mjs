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
const { SCENE_COOLDOWN_MS, SIP_COOLDOWN_MS } = await tsImport("../../src/shared/saloon.ts", import.meta.url);
const { hasAnimalPack } = await tsImport("../../src/server/animalPack.ts", import.meta.url);
const { AVATARS, HOUSE_AVATARS } = await tsImport("../../src/shared/tavern.ts", import.meta.url);
const animals = hasAnimalPack("public");
assert.equal(hasAnimalPack("dist"), animals, "Rebuild the client and server after changing the animal pack");
const outfits = animals ? AVATARS : HOUSE_AVATARS;
// Network IDs predate the public names. Check the actual files, including both aliases.
const animalNames = { pig: "pig", fox: "fox", dog: "dog", goat: "bull", rabbit: "rabbit", shark: "rhino" };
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
const toggleView = peer => activate(peer, peer.page.locator("[data-camera=follow]"));
// The dealer visits each chair. Allow the whole circuit (and any preceding
// collection/shuffle) to finish even with five WebGL contexts on the same GPU.
const dealTimeout = 20_000;

// Check before a click can auto-scroll a clipped control back into view.
async function checkActionRail(peer, name) {
  const rail = peer.page.locator(".inn-actions");
  const button = rail.locator(`[data-action="${name}"]`);
  await expect(button).toBeVisible({ timeout: dealTimeout });
  await expect(button).toBeInViewport({ ratio: 1 });
  const { width } = peer.page.viewportSize();
  const [panel, stage] = await Promise.all([rail.boundingBox(), stageOf(peer).boundingBox()]);
  assert.ok(width - panel.x - panel.width <= 25 && panel.x > width * .32, `${name}: right edge`);
  assert.ok(stage.x + stage.width <= panel.x || stage.y + stage.height <= panel.y, `${name}: clear of table`);
}

// From the chair the camera is first-person, so most seats are out of frame.
// The raised camera frames the whole table and keeps every seat selectable.
async function overview(peer) {
  if (await stageOf(peer).getAttribute("data-mode") !== "overview") await toggleView(peer);
  await expect(stageOf(peer)).toHaveAttribute("data-mode", "overview");
}

async function backToChair(peer) {
  if (await stageOf(peer).getAttribute("data-mode") === "overview") await toggleView(peer);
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
    if (String(payload).startsWith('42["h",')) peer.head = JSON.parse(String(payload).slice(2))[1];
  }));
  await page.route("**/*.woff2", paceFonts);
  await page.goto(origin);
  const choices = page.locator("#access-form [data-avatar]");
  await expect(choices).toHaveCount(outfits.length);
  assert.deepEqual(await choices.evaluateAll(nodes => nodes.map(node => node.dataset.avatar)), outfits);
  await expect(page.locator("#access-form [data-avatar=penguin]")).toHaveAttribute("aria-pressed", "true");
  const choice = page.locator(`#access-form [data-avatar="${avatar}"]`);
  if (avatar === "penguin" || avatar === "snowcat") {
    await expect(choice).toHaveAccessibleName(avatar === "penguin" ? "雪团企鹅" : "奶盖白猫");
    await expect(choice.locator(".inn-art")).toHaveCSS("background-image", /heads9\.webp/);
    await expect(choice.locator(".inn-art")).toHaveCSS("background-position", avatar === "penguin" ? "100% 50%" : "0% 100%");
  }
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
    await expect(peer.page.locator("[data-stick]:is([data-active],[data-floating])")).toHaveCount(0);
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
    await expect(viewer.page.locator("[data-bar]")).toHaveCount(0);
    await expect(viewer.page.locator("[data-camera=reset]")).toBeVisible();
    await expect(viewer.page.locator("[data-neck=menu]")).toBeVisible();
    await expect(viewer.page.locator("[data-stick]")).toBeHidden();
    await expect(viewer.page.locator("[data-put]:visible, [data-leave-counter]:visible")).toHaveCount(0);
    await expect(stageOf(viewer)).toHaveAttribute("data-mode", "seat");
    await expect(seat(viewer, viewer)).toBeHidden();
    await expect(viewer.page.locator(".inn-seat[data-player-id]:visible").first()).toBeVisible();
    if (viewer.mobile) await pinchOverview(viewer);
    await overview(viewer);
    await expect(viewer.page.locator(".inn-seat[data-player-id]")).toHaveCount(5);
    await expect(viewer.page.locator(".inn-tricks button:visible")).toHaveText(["离座", "全桌"]);
    for (const player of peers) {
      const card = seat(viewer, player);
      await expect(card).toContainText(player.name);
      const art = card.locator(".inn-body > .inn-actor[data-actor] > .inn-art");
      await expect(art).toBeVisible();
      await expect(art).toHaveCSS("background-position", player.position);
    }
  }
  const guest = peers[1];
  await act(guest, "ready");
  await expect(action(guest, "ready")).toHaveText("取消准备");
  await act(guest, "wardrobe");
  const folio = guest.page.locator(".guise-folio");
  await expect(folio).toHaveAttribute("data-look", guest.avatar);
  await activate(guest, folio.locator('[data-turn="-1"]'));
  await expect(folio).toHaveAttribute("data-look", "moss");
  await expect(folio.locator(".guise-figure")).toHaveCSS("background-image", /looks9\.webp/);
  await expect(folio.locator("[data-wear]")).toHaveAccessibleName("换上薄荷黑猫");
  for (let i=0;i<3;i++) await activate(guest, folio.locator('[data-turn="1"]'));
  await expect(folio).toHaveAttribute("data-look", "bun");
  await expect(folio.locator("[data-wear]")).toHaveAccessibleName("换上团子和橘子");
  await expect(guest.page.locator(".inn-wardrobe [aria-pressed=true]")).toHaveAttribute("data-avatar", guest.avatar);
  await expect(seat(peers[0], guest).locator(".inn-art")).toHaveCSS("background-position", guest.position);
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
  // Wrap past the optional animals, then check the original atlas and wear the last house outfit.
  const host = peers[0];
  await act(host, "wardrobe");
  const preview = host.page.locator(".guise-folio");
  for (const avatar of outfits.slice(HOUSE_AVATARS.length).reverse()) {
    await activate(host, preview.locator('[data-turn="-1"]'));
    await expect(preview).toHaveAttribute("data-look", avatar);
    const path = `/assets/animals/${animalNames[avatar]}`;
    const art = `url("${new URL(path + ".png", host.page.url()).href}")`;
    await expect(preview.locator(".guise-figure")).toHaveCSS("background-image", art);
    if (avatar === "shark") {
      // A correct wardrobe preview does not guarantee the other players see the change.
      const [model] = await Promise.all([
        guest.page.waitForResponse(res => new URL(res.url()).pathname === path + ".glb"),
        activate(host, preview.locator("[data-wear]")),
      ]);
      assert.ok(model.ok());
      const bytes = await model.body();
      assert.equal(bytes.toString("ascii", 0, 4), "glTF");
      const gltf = JSON.parse(bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12)));
      for (const { uri } of gltf.images) {
        const url = new URL(uri, model.url()).href;
        await expect.poll(() => guest.page.evaluate(url =>
          performance.getEntriesByName(url).some(entry => entry.decodedBodySize > 0), url)).toBe(true);
      }
      // WebGL hides the flat portrait's background, but keeps its fallback URL.
      await expect(seat(guest, host).locator(".animal-art")).toHaveAttribute("style", `--animal:url(${path}.png)`);
      await act(host, "wardrobe");
      await expect(preview).toHaveAttribute("data-look", avatar);
    }
  }
  await activate(host, preview.locator('[data-turn="-1"]'));
  await expect(preview).toHaveAttribute("data-look", "blush");
  await expect(preview.locator(".guise-figure")).toHaveCSS("background-position", "100% 100%");
  await expect(preview.locator("[data-wear]")).toHaveAccessibleName("换上浅绯");
  await activate(host, preview.locator('[data-turn="-1"]'));
  await expect(preview).toHaveAttribute("data-look", "rose");
  await expect(preview.locator(".guise-figure")).toHaveCSS("background-position", "50% 100%");
  await expect(preview.locator("[data-wear]")).toHaveAccessibleName("换上蔷薇");
  await activate(host, preview.locator('[data-turn="1"]'));
  await activate(host, preview.locator("[data-wear]"));
  await expect(seat(guest, host).locator(".inn-art")).toHaveCSS("background-position", "100% 100%");
  await host.page.reload();
  await expect(world(host)).toBeVisible({ timeout: 15_000 });
  await overview(host);
  await expect(seat(host, host).locator(".inn-art")).toHaveCSS("background-position", "100% 100%");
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
async function strafe(peer, during, direction = -1) {
  const { page, mobile } = peer;
  if (!mobile) {
    const key = direction < 0 ? "ArrowLeft" : "ArrowRight";
    await page.keyboard.down(key);
    try { await during(() => page.keyboard.press("Space")); }
    finally { await page.keyboard.up(key); }
    return;
  }
  const session = await page.context().newCDPSession(page);
  const box = await page.locator("[data-stick]").boundingBox();
  const center = { id: 1, x: box.x + box.width/2, y: box.y + box.height/2 };
  const thumb = { ...center, x: center.x + direction * box.width * .37 };
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [center] });
  await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [thumb] });
  try { await during(() => press(session, peer, "[data-move=jump]", [thumb])); }
  finally {
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await session.detach();
  }
}

async function checkHead(peer) {
  const menu = peer.page.locator("[data-neck=menu]");
  const toggle = peer.page.locator("[data-neck=toggle]");
  const reach = peer.page.locator("[data-neck=KeyW]");
  await activate(peer, menu);
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await activate(peer, toggle);
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(reach).toBeDisabled();
  if (peer.mobile) {
    await peer.page.locator("[data-neck=Digit1]").tap();
    await expect.poll(() => peer.head?.wave ?? 0).toBeGreaterThan(0);
  }
  await activate(peer, toggle);
  await expect(reach).toBeEnabled();
  await activate(peer, menu);
  if (!peer.mobile) {
    await peer.page.keyboard.down("w");
    try { await expect.poll(() => peer.head?.z ?? 0).toBeGreaterThan(0); }
    finally { await peer.page.keyboard.up("w"); }
    await peer.page.keyboard.press("r");
    await expect.poll(() => peer.head?.z).toBe(0);
  }
  await expect(stageOf(peer)).not.toHaveAttribute("data-roaming","true");
  await expect(peer.page.locator("[data-stick]")).toBeHidden();
}

async function stand(peer) {
  await activate(peer, peer.page.locator("[data-stand]"));
  await expect(stageOf(peer)).toHaveAttribute("data-roaming","true");
  await expect(peer.page.locator(".inn-tricks button:visible")).toHaveText(["跳跃", "回座", "全桌"]);
  await expect(peer.page.locator("[data-stick]")).toBeVisible();
}

async function sit(peer, viewer) {
  const ready = action(peer, "ready");
  const before = await ready.count() ? await ready.textContent() : null;
  if (peer.mobile) await peer.page.locator("[data-move=sit]").tap();
  else await peer.page.keyboard.press("r");
  await expect(peer.page.locator(".inn-stage[data-roaming]")).toHaveCount(0);
  await expect(viewer.page.locator(`.inn-pawn[data-walker="${peer.id}"]`)).toHaveCount(0);
  await expect(seat(viewer, peer).locator(".inn-body.inn-away")).toHaveCount(0);
  if (before) await expect(ready, "A tap on Sit must not toggle Ready").toHaveText(before);
  await expect(peer.page.locator("[data-stand]")).toBeVisible();
  await expect(stageOf(peer), "Sitting down must bring the camera back to the chair").toHaveAttribute("data-mode", /^(seat|overview)$/);
}

// Exercise the actual multi-touch browser path, including lifting the jump
// finger first. The joystick must retain capture until its own finger lifts.
async function checkStick(peer, viewer) {
  const page = peer.page;
  await page.bringToFront();
  await stand(peer);
  const stick = page.locator("[data-stick]");
  const rect = await stageOf(peer).boundingBox();
  const jump = await page.locator("[data-move=jump]").boundingBox();
  const pivot = {id:1,x:rect.x+rect.width*.18,y:rect.y+rect.height*.64};
  const point = {id:1,x:pivot.x+19,y:pivot.y-31};
  const second = {id:2,x:jump.x+jump.width/2,y:jump.y+jump.height/2};
  const session = await page.context().newCDPSession(page);
  const touch = (type,...touchPoints) => session.send("Input.dispatchTouchEvent",{type,touchPoints});
  const walker = viewer.page.locator(`[data-walker="${peer.id}"]`);
  await touch("touchStart",pivot);
  const floating = page.locator("[data-stick][data-floating][data-active]");
  await expect(floating).toBeVisible();
  const base = await floating.boundingBox();
  assert.ok(Math.hypot(base.x + base.width/2 - pivot.x, base.y + base.height/2 - pivot.y) < 2);
  await expect(walker).toBeAttached();
  await touch("touchMove",point);
  await expect(walker).toBeAttached();
  const vector = await floating.evaluate(el => ["x","y"].map(axis => parseFloat(el.style.getPropertyValue("--stick-"+axis))));
  assert.ok(Math.abs(vector[0]/vector[1]+19/31)<.05);
  await touch("touchStart",point,second);
  await expect(walker.locator(".inn-leap.inn-hop")).toBeAttached();
  await touch("touchEnd",second);
  await touch("touchMove",{...point,x:pivot.x-65});
  await expect.poll(() => stick.evaluate(el => parseFloat(el.style.getPropertyValue("--stick-x")))).toBeLessThan(-15);
  await touch("touchEnd");
  await expect(stick).not.toHaveAttribute("data-active","");
  await expect(stick).not.toHaveAttribute("data-floating","");
  await checkConvergence(peer, walker);
  await sit(peer, viewer);
  await session.detach();
}

async function checkMotion(peer, viewer) {
  await overview(viewer);
  await peer.page.bringToFront();
  await backToChair(peer); // Standing up from first person hands over to the follow camera.
  const walker = viewer.page.locator(`.inn-roam .inn-pawn[data-walker="${peer.id}"]`);
  await stand(peer);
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
  await stand(mobile);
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
  await backToChair(mobile);
  await expect(follow).toHaveAttribute("aria-pressed", "false");
}

// Mix on a phone-sized canvas. The back shelf and the glass are
// screen-space targets inside the stage, even when the canvas extends behind the HUD.
async function checkCounter(peer, viewer) {
  const { page } = peer;
  await page.bringToFront();
  const stage = stageOf(peer), prompt = stage.locator(".inn-use");
  const leave = stage.locator("[data-leave-counter]");
  // From the second chair, pushing right follows the table's tangent up to the bar.
  await backToChair(peer);
  await stand(peer);
  await strafe(peer, () => expect(prompt).toContainText("吧台", { timeout: 15000 }), 1);
  await expect(stage).toHaveAttribute("data-mode", "follow");
  await activate(peer, prompt);
  await expect(stage).toHaveAttribute("data-mode", "mix");
  await expect(stage.locator("[data-put]")).toBeHidden();
  await activate(peer, leave);
  await expect(stage).toHaveAttribute("data-mode", "follow");
  await expect(leave).toBeHidden();
  await expect(prompt).toContainText("吧台");
  await page.keyboard.press("e");
  await expect(stage).toHaveAttribute("data-mode", "mix");
  const rect = await stage.boundingBox();
  const tap = (x,y) => page.touchscreen.tap(rect.x + rect.width*x, rect.y + rect.height*y);
  await delay(1400);
  await tap(.155,.395);
  const book = page.locator(".cellar-ledger");
  await expect(book).toBeVisible();
  const current = await book.locator("h2").textContent();
  await book.locator("[data-next]").tap();
  await expect(book.locator("h2")).not.toHaveText(current);
  await book.locator("[data-close]").tap();
  await tap(.58,.565);
  await expect(prompt).toContainText("湖水蓝酿");
  await tap(.5,.755);
  await expect(prompt).toContainText("●○○");
  await tap(.5,.755);
  await expect(prompt).toContainText("●●○");
  await tap(.16,.77);
  await expect(stage.locator("[data-put]")).toHaveText("洗杯");
  await tap(.717,.565);
  await expect(prompt).toContainText("月光奶");
  await tap(.5,.755);
  await expect(prompt).toContainText("初雪");
  await activate(peer,prompt);
  await expect(stage).toHaveAttribute("data-mode", "follow");
  await expect(prompt).toContainText("抿一口");
  await activate(peer,prompt);
  await delay(SIP_COOLDOWN_MS + 150);
  await activate(peer,stage.locator("[data-put]"));
  await expect(stage.locator("[data-put]")).toHaveText("取消");
  await expect(prompt).toBeDisabled();
  await tap(.81,.81);
  await expect(prompt).toContainText("拾起");
  await delay(SCENE_COOLDOWN_MS + 50);
  await activate(peer,prompt);
  await expect(prompt).toContainText("抿一口");
  await sit(peer,viewer);
  await expect(prompt).toContainText("抿一口");
}

// The opening night waits for every player. Press whatever the dealer asks for
// on each screen until the leader may pick a team.
async function checkNight(peers) {
  const pressed = { peek: new Set(), "finish-peek": new Set(), bow: new Set(), rise: new Set(), lower: new Set() };
  const phase = peer => peer.page.locator(".inn-room").getAttribute("data-phase");
  for (const peer of peers) await expect(peer.page.locator(".inn-room")).toHaveAttribute("data-phase", "reveal");
  await Promise.all(peers.map(async peer => {
    await checkActionRail(peer, "peek");
    await expect(peer.page.locator(".night-ritual [data-action=peek]")).toBeEnabled({ timeout: dealTimeout });
    await expect(stageOf(peer)).not.toHaveAttribute("data-dealing", "", { timeout: dealTimeout });
    await expect(peer.page.locator(".night-note,.night-count,.inn-prompt")).toHaveCount(0);
    await expect(peer.page.locator(".night-ritual [data-action=peek]")).toHaveText("看牌");
    await expect(stageOf(peer).locator(".inn-use")).not.toHaveClass(/\bon\b/);
  }));
  const reader = peers[0];
  const finish = reader.page.locator(".night-ritual [data-action=finish-peek]");
  await reader.page.keyboard.press("Space");
  await expect(reader.page.locator(".night-ritual [data-action=peek]")).toHaveCount(0);
  await expect(stageOf(reader)).toHaveAttribute("data-peeking", "");
  await expect(reader.page.locator(".inn-stage[data-roaming]")).toHaveCount(0);
  await expect(finish).toHaveText("看完了");
  pressed.peek.add(reader.id);
  // Releasing Space and waiting beyond the old auto-close must both leave the card open.
  await delay(4000);
  await expect(stageOf(reader)).toHaveAttribute("data-peeking", "");
  await checkActionRail(reader, "finish-peek");
  await activate(reader, finish);
  await expect(finish).toHaveCount(0);
  await expect(stageOf(reader)).not.toHaveAttribute("data-peeking", "");
  pressed["finish-peek"].add(reader.id);
  const deadline = Date.now() + 120_000;
  await Promise.all(peers.map(async peer => {
    while (await phase(peer) === "reveal") {
      assert.ok(Date.now() < deadline, "The opening night did not finish");
      for (const name of Object.keys(pressed)) {
        const button = peer.page.locator(`.night-ritual [data-action="${name}"]:enabled:visible`);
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
  assert.equal(pressed["finish-peek"].size, 5, "Every reader explicitly finishes looking");
  assert.equal(pressed.bow.size, 5, "Every player lowers their head");
  // A fresh table uses the standard five-player cast: the evil pair, Merlin and Percival rise;
  // the single villager has nothing to be shown (the two-villager "kin" step only fits six or more).
  assert.equal(pressed.rise.size, 4, "The dealer calls everyone with something to see");
  assert.deepEqual(pressed.lower, pressed.rise, "Every called player explicitly closes their eyes");
}

async function checkBallot(peer, first, second) {
  await expect(action(peer, first)).toBeEnabled({ timeout: dealTimeout });
  await expect(stageOf(peer)).not.toHaveAttribute("data-dealing", "", { timeout: dealTimeout });
  for (const name of [first, second]) {
    const card = action(peer, name);
    await expect(card).toBeVisible({ timeout: dealTimeout });
    await expect(card).toHaveClass(first === "vote-yes" ? /\bvote-lamp\b/ : /\bballot-face\b/);
  }
  // Only evil players may submit a failed mission.
  if (second === "vote-no") await expect(action(peer, second)).toBeEnabled({ timeout: dealTimeout });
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
  await checkActionRail(leader, "propose");
  // The guest who left the bar still has a glass. Its actions and the walking
  // controls belong at the right edge too, clear of the floating stick.
  const drinker = peers[1].page;
  const sip = drinker.locator(".inn-interact .inn-use");
  await expect(sip).toContainText("抿一口");
  for (const control of [sip, drinker.locator(".inn-tricks")]) {
    await expect(control).toBeInViewport({ ratio: 1 });
    const bounds = await control.boundingBox();
    assert.ok(drinker.viewportSize().width - bounds.x - bounds.width <= 25);
  }
  await overview(leader);
  const cards = leader.page.locator(".player-card[role=button]");
  await stand(voter);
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
    await Promise.all(peers.map(peer => checkBallot(peer, "vote-yes", "vote-no")));
    return team;
  }
  const original = await propose(0);
  await checkActionRail(leader, "withdraw");
  await checkActionRail(voter, "vote-yes");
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
  await expect(stageOf(leader)).toHaveAttribute("data-mode", "overview");
  const replacement = await propose(2);
  // Let the camera move from the overview and the wider seated lens to the switches.
  await delay(800);
  // Vote on the glass switches themselves. One dissenter exercises red and green together.
  for (const peer of peers) {
    const box = await stageOf(peer).boundingBox();
    const focal = Math.min(box.width*.87, box.height*.98);
    const x = box.x+box.width*.5+(peer === voter ? .20 : -.20)*focal;
    const y = box.y+box.height*.5-.045*focal;
    if (peer.mobile) await peer.page.touchscreen.tap(x,y);
    else await peer.page.mouse.click(x,y);
    await expect(action(peer, "vote-yes"), peer.name + " lamp").toBeHidden();
  }
  await expect(stageOf(leader)).toHaveAttribute("data-lights","", {timeout:4000});
  await expect(leader.page.locator(".lamp-tally")).toHaveText(/4\s*1/);
  await expect(action(leader, "withdraw")).toBeHidden();
  await Promise.all(peers.map(async peer => {
    await expect(peer.page.locator(".inn-room")).toHaveAttribute("data-phase", "mission", { timeout: dealTimeout });
    if (replacement.includes(peer.id)) {
      await checkBallot(peer, "mission-success", "mission-fail");
      await checkActionRail(peer, "mission-success");
    }
  }));
  // Check nonparticipants after the team has received its cards.
  for (const peer of peers.filter(peer => !replacement.includes(peer.id))) {
    await expect(action(peer, "mission-success")).toBeHidden();
    await expect(action(peer, "mission-fail")).toBeHidden();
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
  for (const avatar of ["moss", "kid", "bun", "snowcat", "penguin"]) {
    peers.push(await enter(browser, origin, peers.length, avatar));
  }
  await checkSeats(peers);
  console.log("5 browser sessions with 3D canvases, desktop and touch seating, avatar change and ready status after reload PASS");
  await checkHead(peers[0]);
  await checkHead(peers[1]);
  console.log("Keyboard reach, touch wave and seated movement lock PASS");
  await checkMotion(peers[0], peers[1]);
  await checkMotion(peers[1], peers[0]);
  console.log("Remote movement, jumping and sitting PASS");
  await checkStick(peers[1],peers[0]);
  console.log("Floating stick drag, two-finger jump, release and remote convergence PASS");
  await checkWorld(peers);
  console.log("Tap to walk, overview toggle and return to chair PASS");
  await checkCounter(peers[1], peers[0]);
  console.log("Walk to bar, enter and leave, touch book, shelf, bottle return, three pours, sipping, placing, pickup and seating PASS");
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
  const penguin = peers.find(peer => peer.avatar === "penguin");
  await expect(seat(participant, penguin).locator(".inn-actor > .inn-art")).toHaveCSS("background-image", /heads9\.webp/);
  await expect(seat(participant, peers[0]).locator(".inn-actor > .inn-art")).toHaveCSS("background-position", "100% 100%");
  await expect(seat(participant, participant)).toBeVisible();
  await expect(action(participant, "mission-success")).toBeEnabled();
  console.log("WebGL loss falls back to the same playable mission PASS");
  const member = await Promise.any(peers.filter(p => p !== participant).map(async p => {
    await action(p,"mission-success").waitFor({state:"visible"});
    return p;
  }));
  // The two clients need not share a left/right order. Read this player's order only.
  const left = await member.page.locator(".mission-buttons button").first().getAttribute("data-action");
  const box = await stageOf(member).boundingBox();
  const focal = Math.min(box.width*.84,box.height*1.64);
  const x = box.x+box.width*.5+(left==="mission-success"?-.28:.28)*focal;
  const y = box.y+box.height*.5-.04*focal;
  if (member.mobile) await member.page.touchscreen.tap(x,y);
  else await member.page.mouse.click(x,y);
  await expect(action(member, "mission-success")).toBeHidden();
  await act(participant,"mission-success");
  await expect(stageOf(member)).toHaveAttribute("data-showdown","");
  await expect(member.page.locator(".mission-outcome h2")).toBeHidden();
  await expect(member.page.locator(".mission-outcome h2")).toBeVisible({timeout:10000});
  for (const p of [member,participant]) {
    await expect(p.page.locator(".mission-outcome h2")).toHaveText("任务成功");
    await expect(p.page.locator(".outcome-card.success")).toHaveCount(2);
  }
  console.log("Red/green switches, private folded hand, fallback submission and shared reveal PASS");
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
