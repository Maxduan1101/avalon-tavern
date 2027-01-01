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
      ...process.env, HOST: host, PORT: String(port), APP_MODE: "lan", PRIVATE_TABLE: "1",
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

async function enter(browser, origin, index, avatar) {
  const mobile = index % 2 === 1;
  const context = await browser.newContext({
    isMobile: mobile, hasTouch: mobile,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 850 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  const name = `酒客${index + 1}`;
  const peer = { mobile, page, name };
  page.on("pageerror", error => errors.push(`${name}: ${error.message}`));
  page.on("response", res => {
    const path = new URL(res.url()).pathname;
    if (res.status() >= 400 && path !== "/favicon.ico") errors.push(`${name}: HTTP ${res.status()} ${path}`);
  });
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
  await expect(mine).toBeVisible({ timeout: 15_000 });
  return { ...peer, position, id: await mine.getAttribute("data-player-id") };
}

async function checkSeats(peers) {
  assert.equal(new Set(peers.map(peer => peer.id)).size, 5);
  assert.equal(new Set(peers.map(peer => peer.position)).size, 5);
  for (const viewer of peers) {
    await expect(world(viewer)).toBeVisible({ timeout: 15_000 });
    await expect(viewer.page.locator(".inn-seat[data-player-id]")).toHaveCount(5);
    await expect(viewer.page.locator("[data-gesture=hand],[data-gesture=cheers],[data-gesture=laugh]")).toHaveCount(0);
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
  const owl = guest.page.locator(".inn-wardrobe [data-avatar=ice]");
  const newPosition = await spritePosition(owl);
  assert.notEqual(newPosition, guest.position);
  await activate(guest, owl);
  await expect(owl).toBeHidden();
  await expect(seat(peers[0], guest).locator(".inn-art")).toHaveCSS("background-position", newPosition);
  await guest.page.reload();
  await expect(action(guest, "ready")).toHaveText("取消准备");
  await expect(world(guest)).toBeVisible({ timeout: 15_000 });
  for (const viewer of peers) {
    await expect(seat(viewer, guest).locator(".player-card.ready .inn-art")).toHaveCSS("background-position", newPosition);
  }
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

async function checkConvergence(peer, walker) {
  await expect.poll(async () => {
    const [local, remote] = await Promise.all([coordinates(peer.page.locator(".inn-pawn.own")), coordinates(walker)]);
    return Math.hypot(local[0]-remote[0], local[1]-remote[1]);
  }).toBeLessThan(.001);
}

// The dash lasts only 215 ms. Observe transitions in each browser so a busy
// renderer cannot hide the overlap with a jump between Playwright polls.
async function watchDash(pawn) {
  return pawn.evaluateHandle(el => {
    const button = el.ownerDocument.querySelector("[data-move=dash]");
    const state = { dashes: 0, overlap: false, start: 0, end: 0 };
    const observer = new globalThis.MutationObserver(records => {
      for (const { attributeName } of records) {
        if (attributeName === "data-dash" && el.hasAttribute("data-dash")) state.dashes++;
        if (attributeName === "aria-disabled") {
          if (button.getAttribute("aria-disabled") === "true") state.start = performance.now();
          else state.end = performance.now();
        }
      }
      if (el.hasAttribute("data-dash") && el.querySelector(".inn-leap[data-hop]")) state.overlap = true;
    });
    observer.observe(el, { attributes: true, subtree: true, attributeFilter: ["data-dash","data-hop"] });
    observer.observe(button, { attributes: true, attributeFilter: ["aria-disabled"] });
    return () => { observer.disconnect(); return state; };
  });
}

async function checkDash(peer, viewer) {
  const { page, mobile } = peer;
  await page.bringToFront();
  const dash = page.locator("[data-move=dash]");
  const jump = page.locator("[data-move=jump]");
  const own = page.locator(".inn-pawn.own");
  const walker = viewer.page.locator(`.inn-pawn[data-walker="${peer.id}"]`);
  // Start tangentially to the table, clear of all three raised platforms.
  if (mobile) await tapStick(peer, 1, 0);
  else await page.keyboard.press("ArrowRight");
  await expect(own).toBeVisible();
  await expect(walker).toBeVisible();
  await checkConvergence(peer, walker);
  const before = await coordinates(own);
  await dash.scrollIntoViewIfNeeded();
  await expect(dash).toBeEnabled();
  const dashBox = await dash.boundingBox(), jumpBox = await jump.boundingBox();
  const tap = box => page.touchscreen.tap(box.x + box.width/2, box.y + box.height/2);
  const [local, remote] = await Promise.all([watchDash(own), watchDash(walker)]);
  if (mobile) {
    await dash.tap();
    await tap(jumpBox);
  } else {
    await page.keyboard.press("Shift");
    await page.keyboard.press("Space");
  }
  await expect(dash).toHaveAttribute("aria-disabled", "true");
  await expect(walker.locator(".inn-leap.inn-hop")).toBeVisible();
  await expect(own).not.toHaveAttribute("data-dash", /.*/);
  // A raw touch tests the lockout without Playwright waiting for re-enablement.
  if (mobile) await tap(dashBox);
  else await page.keyboard.press("Shift");
  await expect(dash).toHaveAttribute("aria-disabled", "true");
  await expect(dash).toBeEnabled({ timeout: 2500 });
  const [a, b] = await Promise.all([local, remote].map(handle => handle.evaluate(stop => stop())));
  await Promise.all([local.dispose(), remote.dispose()]);
  assert.equal(a.dashes, 1, "A second input during cooldown must be ignored");
  assert.equal(b.dashes, 1, "Other players should see one dash");
  assert.ok(a.overlap && b.overlap, "Jump must start during the dash on both screens");
  assert.ok(a.start > 0 && a.end - a.start >= 1180, "Dash should recharge after 1.2 seconds");
  await checkConvergence(peer, walker);
  const after = await coordinates(walker);
  const distance = Math.hypot(after[0]-before[0], after[1]-before[1]);
  assert.ok(Math.abs(distance-.216) < .003, "Expected a single full dash");

  // A fresh dash must work after the cooldown, and sitting cancels it.
  if (mobile) await dash.tap();
  else await page.keyboard.press("Shift");
  await expect(dash).toHaveAttribute("aria-disabled", "true");
  if (mobile) await page.locator("[data-move=sit]").tap();
  else await page.keyboard.press("r");
  await expect(own).toHaveCount(0);
  await expect(walker).toHaveCount(0);
  await expect(seat(viewer, peer).locator(".inn-body.inn-away")).toHaveCount(0);
  await expect(seat(viewer, peer)).toBeVisible();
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
  await expect(walker).toBeVisible();
  const vector = await stick.evaluate(el => ["x","y"].map(axis => parseFloat(el.style.getPropertyValue("--stick-"+axis))));
  assert.ok(Math.abs(vector[0]/vector[1]+19/31)<.05);
  await touch("touchStart",point,second);
  await expect(walker.locator(".inn-leap.inn-hop")).toBeVisible();
  await touch("touchEnd",second);
  await touch("touchMove",{...point,x:pivot.x-65});
  await expect.poll(() => stick.evaluate(el => parseFloat(el.style.getPropertyValue("--stick-x")))).toBeLessThan(-15);
  await touch("touchEnd");
  await expect(stick).not.toHaveAttribute("data-active","");
  await checkConvergence(peer, walker);
  await page.locator("[data-move=sit]").tap();
  await expect(walker).toHaveCount(0);
  await session.detach();
}

async function checkMotion(peer, viewer) {
  await peer.page.bringToFront();
  const move = direction => activate(peer, peer.page.locator(`[data-move="${direction}"]`));
  const walker = viewer.page.locator(`.inn-roam .inn-pawn[data-walker="${peer.id}"]`);
  const roaming = peer.page.locator(".inn-stage[data-roaming]");
  if (peer.mobile) await tapStick(peer, .26, -.95);
  else await peer.page.keyboard.press("ArrowUp");
  await expect(roaming).toBeVisible();
  await expect(walker).toBeVisible();
  await expect(walker).toContainText(peer.name);
  const x = await walker.evaluate(el => Number(el.style.getPropertyValue("--walk-x")));
  const direction = x < 0.5 ? "right" : "left";
  if (peer.mobile) await tapStick(peer, direction==="left"?-1:1, .18);
  else await peer.page.keyboard.press(direction === "right" ? "ArrowRight" : "ArrowLeft");
  await expect.poll(() => walker.evaluate(el => Number(el.style.getPropertyValue("--walk-x")))).not.toBe(x);
  if (peer.mobile) await move("jump");
  else await peer.page.keyboard.press("Space");
  await expect(walker.locator(".inn-leap.inn-hop")).toBeVisible();
  if (peer.mobile) await move("sit");
  else await peer.page.keyboard.press("r");
  await expect(roaming).toHaveCount(0);
  await expect(walker).toHaveCount(0);
  await expect(seat(viewer, peer).locator(".inn-body.inn-away")).toHaveCount(0);
  const gesture = peer.mobile ? "fart" : "dice";
  await activate(peer, peer.page.locator(`[data-gesture="${gesture}"]`));
  const effect = seat(viewer, peer).locator(`[data-fx="${gesture}"] .inn-fx b`);
  await expect(effect).toBeVisible();
  if (gesture === "dice") await expect(effect).toHaveText(/^[1-6]$/);
}

async function checkCourse(host) {
  // The host faces the default camera from the first seat. Project the three
  // pad tops onto this viewport, so this exercises real ray hits on the mesh.
  const page=host.page;
  await page.bringToFront();
  await page.keyboard.press("ArrowDown");
  const hud=page.locator(".inn-course");
  await expect(hud).toBeVisible();
  const {x:left,y:top,width:w,height:h}=await page.locator(".inn-stage").boundingBox();
  const pitch=w/h<1.1?.82:.615;
  const span=Math.max(w/h<1.1?8.45:7.94,10.32*h/w);
  const targets=[[0,.43,-1.4],[-1.47,.66,.37],[.84,.90,1.12]];
  for (const [i,[x,y,z]] of targets.entries()) {
    const ratio=h/span*17/(17-y*Math.sin(pitch)-z*Math.cos(pitch));
    await page.mouse.click(left+w/2+x*ratio,top+h/2-(y*Math.cos(pitch)-z*Math.sin(pitch))*ratio);
    await expect(hud).toHaveAttribute("data-next",String(i+1));
  }
  await expect(hud).toContainText("挑战完成");
  await page.keyboard.press("r");
  await expect(hud).toBeHidden();
  await expect(hud).toHaveAttribute("data-next","0");
}

async function checkWorld(peers) {
  const mobile = peers[3], roller = peers[2]; // Different players from dice/fart to avoid the cooldown.
  await mobile.page.bringToFront();
  const stage = mobile.page.locator(".inn-stage");
  const { width, height } = await stage.boundingBox();
  await stage.tap({ position: { x: width * .6, y: height * .5 } });
  const walker = peers[0].page.locator(`.inn-pawn[data-walker="${mobile.id}"]`);
  await expect(walker).toBeVisible();
  const follow = mobile.page.locator("[data-camera=follow]");
  await follow.tap();
  await expect(follow).toHaveAttribute("aria-pressed", "true");
  await mobile.page.locator("[data-camera=reset]").tap();
  await expect(follow).toHaveAttribute("aria-pressed", "false");
  await mobile.page.locator("[data-move=sit]").tap();
  await expect(walker).toHaveCount(0);

  await roller.page.locator("[data-gesture=dice]").click();
  const results = await Promise.all(peers.map(viewer =>
    seat(viewer, roller).locator("[data-fx=dice] .inn-fx b").textContent()));
  assert.match(results[0], /^[1-6]$/);
  assert.deepEqual(results, Array(5).fill(results[0]));
}

async function checkWithdrawal(peers) {
  for (const peer of peers.slice(2)) await act(peer, "ready");
  await act(peers[0], "start");
  // Any seat can be the leader. The identity reveal lasts ten seconds.
  const leader = await Promise.any(peers.map(async peer => {
    await action(peer, "propose").waitFor({ state: "visible", timeout: 22_000 });
    return peer;
  }));
  const voter = peers.find(peer => peer !== leader);
  const cards = leader.page.locator(".player-card[role=button]");
  await tapStick(voter, .2, -.87);
  const pawn = leader.page.locator(`.inn-pawn[data-walker="${voter.id}"]`);
  await expect(pawn).toBeVisible();
  const chair = seat(leader, voter).locator(".player-card[role=button]");
  await activate(leader, chair);
  await expect(chair).toHaveAttribute("aria-pressed", "true");
  await expect(pawn).toBeVisible();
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
  console.log("Remote movement, jumping, sitting and gestures PASS");
  await checkStick(peers[1],peers[0]);
  console.log("Analog drag, two-finger jump, release and remote convergence PASS");
  await checkDash(peers[0], peers[1]);
  await checkDash(peers[1], peers[0]);
  console.log("Shift and touch dash, mid-dash jump, cooldown, remote landing and reseating PASS");
  await checkCourse(peers[0]);
  console.log("Three landings in order, finish and reset PASS");
  await checkWorld(peers);
  console.log("Tap to walk, follow camera, reset and matching dice rolls across all 5 seats PASS");
  await checkWithdrawal(peers);
  assert.deepEqual(errors, []);
  console.log("Selection while walking, partial vote, withdrawal, replacement team, fresh vote and mission PASS");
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
