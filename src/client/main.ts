import { revealedAt } from "../shared/dealClock";
import { phaseAge } from "./hand";
import { mustSit } from "../shared/floorPlan";
import { io, type Socket } from "socket.io-client";
import type { PrivatePlayerState, PublicRoomState } from "../shared/game";
import { privateTable, readEditor, ruleEditor, renderTableRules } from "./privateTable";
import { FACTION_NAMES, getTeamSize, lockedEvilWin } from "../shared/game";
import type { VoiceAccess, VoicePolicy } from "../shared/voice";
import { GameAudio } from "./audio";
import { bindSoundSettings, closeSoundSettings, soundButton } from "./audioControls";
import { bindDisplay, displayButton } from "./displayControls";
import { DialogMotion } from "./dialogMotion";
import { icon } from "./icons";
import { portraitMarkup, rolePortraitCell } from "./portraits";
import { getCompletedQuestDetails } from "./questDetails";
import { formatRoleKnowledge, formatRoleKnowledgeInfo, formatRoleName, formatRoleText, formatSettlement } from "./roleLabels";
import "./table-theme.css";
import "./entry.css";
import "./court.css";
import "./dialogs.css";
import "./mobile-room.css";
import "./tavernEntry.css";
import "./tavern.css";
import { direction } from "./bartender";
import { TavernSound } from "./tavernSound";
import { TavernMotion } from "./tavernMotion";
import { bindAvatarPicker, saveAvatar, savedAvatar, tavernFoyer, wardrobe, webglCanvas } from "./tavernEntry";
import { playGesture, tavernControls } from "./views/tavern";
import { avatarForSeat, type HeadEvent, type TableGesture, type TableMove } from "../shared/tavern";
import type { SceneEcho } from "../shared/saloon";
import { escapeHtml, getTargetPlayerCount, getTimerRemainingMs } from "./viewHelpers";
import * as views from "./views";
import { nightActionOpen } from "./views/table";
import { renderEntry } from "./views/entry";
import { renderLeaderboard } from "./views/history";
import type { LeaderboardPage } from "../shared/leaderboard";
import { renderGalleryModal, renderRoleDetailModal, renderRulesModal } from "./views/helpDialogs";
import { renderDissolveConfirmModal, renderLeaveConfirmModal, renderShareModal, renderSoloModal } from "./views/roomDialogs";
import { VoiceChat } from "./voice";
import { CommandRequests } from "./commandRequests";
import { serverClock } from "./serverClock";
import { PROTOCOL_VERSION, type ClockReply, type GameAck } from "../shared/protocol";
import { patchHtml, RenderEvents } from "./domRenderer";
import { decodeWalk, encodeWalk, type WalkPacket } from "../shared/walkPlan";
import { restoreView, type TableFrame, type TeamDraft } from "../shared/tableFrame";
import { NetworkStateStore } from "./state/networkState";
import { ServerStateStore, type ClientIdentity } from "./state/serverState";
import { selectGameViewContext } from "./state/selectors";
import { UiStateStore } from "./state/uiState";

type Ack = GameAck;
type Identity = ClientIdentity;

const tavernRooms = privateTable && document.documentElement?.dataset.tavernRooms === "1";
const SESSION_KEY = tavernRooms ? "avalon-room-session" : "awalong-lan-session";
const NICKNAME_KEY = "avalon-room-name";
const RECOVERY_INTERVAL_MS = 1500;
const STATE_SYNC_TIMEOUT_MS = 3000;
const REQUEST_ACTIONS: Record<string, string[]> = {
  "room:addAI": ["add-npc"],
  "room:create": ["create", "solo-start"], "room:join": ["join"], "room:start": ["start"],
  "player:setReady": ["ready"], "team:propose": ["propose"], "team:withdraw": ["withdraw"],
  "vote:submit": ["vote-yes", "vote-no"], "mission:submit": ["mission-success", "mission-fail"],
  "assassin:choose": ["assassinate", "strike-now"], "room:leave": ["leave-confirm"],
  "speech:end": ["end-speech"], "night:act": ["peek", "bow", "rise", "lower"], "gun:draw": ["draw-gun"],
  "room:restart": ["restart"], "room:dissolve": ["dissolve-confirm"],
};
// Prefer one persistent WebSocket. Restricted networks can still use HTTP polling.
const socket: Socket = io({ auth: { lean: 1 }, transports: ["websocket", "polling"], tryAllTransports: true });
let lean = false;
const app = document.querySelector<HTMLDivElement>("#app");

const invite = new URLSearchParams(window.location.search).get("room")?.trim().toUpperCase() ?? "";
const stored = readSession();
// An invitation for another table should never reconnect the previous seat.
const serverState = new ServerStateStore(tavernRooms && invite && invite !== stored?.roomCode ? null : stored);
const uiState = new UiStateStore(invite ? "join" : "create", {
  name: tavernRooms ? localStorage.getItem(NICKNAME_KEY) || randomName() : "",
  roomCode: tavernRooms && !/^[A-F0-9]{8}$/.test(invite) ? "" : invite, count: "5",
});
const networkState = new NetworkStateStore(socket.connected);
const gameAudio = new GameAudio((message) => showToast(message));
if(privateTable) gameAudio.dispose();
const voice = new VoiceChat({
  requestAccess: () => new Promise((resolve, reject) => {
    if (!serverState.identity || !socket.connected) { reject(new Error("游戏连接已断开。")); return; }
    socket.timeout(7000).emit("voice:join", authPayload(), (error: Error | null, result: Ack & { access?: VoiceAccess }) => {
      if (error || !result?.ok || !result.access) reject(new Error(result?.error ?? "语音连接超时。"));
      else resolve(result.access);
    });
  }),
  notify: message => showToast(message),
  changed: active => gameAudio.setVoiceActive(active),
});
const renderEvents = new RenderEvents();
const listen = renderEvents.listen.bind(renderEvents);
const dialogMotion = new DialogMotion();
const animatedDialogs = new WeakSet<HTMLElement>();
const commands = new CommandRequests(socket, {
  phaseId: () => serverState.publicState?.phaseId,
  now: () => serverClock.now(),
  canSend: () => !serverState.identity || networkState.sessionReady,
  confirmPhaseChange: request => {
    if (request.event !== "speech:end") return false;
    const state = serverState.publicState;
    const playerId = request.payload.playerId;
    return state?.phase !== "speech" || state.timer?.speakerId !== playerId;
  },
  reconcile: () => { syncClock(); requestStateSync(); },
  uncertain: () => {
    if (!networkState.uncertainNotice) showToast("操作结果尚未确认，连接恢复后会继续核对。");
    networkState.uncertainNotice = true;
  },
});

if (!app) throw new Error("App root not found");

const effects = new TavernSound();
const motion = new TavernMotion(app, pose => {
  if (!serverState.identity || !networkState.sessionReady || !socket.connected) return;
  if (lean) {
    socket.emit("m", encodeWalk(pose));
    motionSound(serverState.identity.playerId,pose);
  } else {
    const { x, y, seated, jump } = pose;
    socket.timeout(2500).emit("player:move", { ...authPayload(), x, y, seated, jump }, () => {});
  }
});
// The foyer and the table share the renderer and tavern geometry.
let world: import("./three/world").World | undefined;
let loadingWorld=false;
let fallbackOnly=false;
// The night asks each player to look at their own card once; the server only
// remembers that during the "peek" step, so the flip is kept for the whole phase.
let localPeekPhaseId="";
let readingCard=false;
// Likewise the server only counts raised heads until the look starts.
let localRaisedKey="";

function viewContext() {
  const state = serverState.publicState;
  const step = state?.night?.step ?? "";
  return {
    ...selectGameViewContext(serverState, uiState, networkState),
    flat: fallbackOnly || (readingCard && !world),
    reading: readingCard,
    peeked: !!state?.night && localPeekPhaseId === state.phaseId,
    raised: !!state?.night && localRaisedKey === `${state.phaseId}:${step}`,
  };
}

/** One ritual gesture, from the panel buttons or from the 3D world. */
function sendNightAct(action: "peek" | "bow" | "rise" | "lower"): void {
  const state = serverState.publicState;
  const night = state?.night;
  if (!state || !night || state.phase !== "reveal") return;
  if (!nightActionOpen(viewContext(), serverState.identity?.playerId ?? "", action)) return;
  if (!ensureServerConnected()) return;
  const step = night.step;
  emitAck("night:act", { ...authPayload(), action }, ack => {
    if (ack.ok) {
      // Remember locally what the server forgets as soon as the step moves on.
      if (action === "peek") localPeekPhaseId = state.phaseId;
      if (action === "rise") localRaisedKey = `${state.phaseId}:${step}`;
      render();
    } else {
      ackToast(ack);
    }
  });
}

function flatView() {
  fallbackOnly=true;
  world?.dispose();
  world=undefined;
  render();
}
function syncWorld() {
  const host=app!.querySelector<HTMLElement>(".inn-world");
  const state=serverState.publicState;
  const me=serverState.identity?.playerId;
  if (!host || fallbackOnly) return;
  const foyer = host.parentElement?.classList.contains("tavern-foyer");
  if (!foyer && (!state || !me || !networkState.serverConnected)) return;
  const stage=app!.querySelector<HTMLElement>(".inn-stage");
  if(world){
    try {
      if (foyer) world.bindFoyer(host);
      else if (state && me) world.bind({ host, stage, me, players: state.players, state, priv: serverState.privateState,
        selected: [...uiState.pendingTeam], questIndex: state.phase === "team" ? uiState.pendingQuestIndex : undefined });
    }
    catch(err){ console.warn("3D view unavailable",err); flatView(); }
  } else if(!loadingWorld && (stage || foyer)) {
    const canvas = webglCanvas();
    if (!canvas) return flatView();
    loadingWorld=true;
    void import("./three/world").then(({World})=>{
      if(!app!.querySelector(".inn-world"))return;
      world=new World(motion,flatView,canvas,effects);
      world.hooks=worldHooks;
      syncWorld();
      if (readingCard && !world?.revealCard()) { readingCard = false; render(); }
    }).catch(err=>{console.warn("3D view unavailable",err);flatView();})
      .finally(()=>{loadingWorld=false;});
  }
}
// The first-person table and bar talk to the same commands as the flat buttons.
function finishPeek() {
  if (!readingCard) return;
  world?.closeCard();
  readingCard = false;
  if (serverState.publicState?.night?.step === "peek") sendNightAct("peek");
  render();
}
const worldHooks: import("./three/world").WorldHooks = {
  head: pose => { if (socket.connected) socket.volatile.emit("h", pose); },
  act: action => sendNightAct(action),
  reading: open => {
    if (readingCard === open) return;
    readingCard = open;
    queueMicrotask(render);
  },
  finish: finishPeek,
  choose: toggleTeamPlayer,
  scene: op => {
    if (!ensureServerConnected()) return;
    socket.timeout(4000).emit("s", op, (failure: Error | null, ack?: Ack) => {
      if (failure) { showToast("没够着，再试一次。"); return; }
      if (ack && !ack.ok) showToast(formatRoleText(ack.error ?? "现在不能这么做。"));
    });
  },
  draw: () => {
    if (!serverState.privateState?.canDraw || !ensureServerConnected()) return;
    emitAck("gun:draw", authPayload(), ack => { if (ack.ok) showToast("左轮已经上了膛。"); else ackToast(ack); });
  },
  fire: targetId => {
    if (!ensureServerConnected()) return;
    emitAck("assassin:choose", { ...authPayload(), targetId }, ackToast);
  },
  toast: message => showToast(message),
};
socket.on("table:scene", (echo: SceneEcho) => {
  if (world) world.echo(echo);
  // Room entry can finish before the 3D bundle downloads on a slow connection.
  else if (echo.k === "fixture") serverState.applyFixture(echo.id, echo.on);
});
function motionSound(id: string, pose: { jump: boolean }) {
  if (!pose.jump) return;
  if (world) world.play(id, "jump");
  else effects.play("jump");
}

socket.on("m", (seat: number, packet: WalkPacket) => {
  const playerId = serverState.publicState?.players[seat]?.id;
  if (!playerId) return;
  const pose = decodeWalk(packet);
  motion.receive({ playerId, ...pose });
  motionSound(playerId,pose);
});
socket.on("table:move", (pose: TableMove) => {
  motion.receive(pose);
  motionSound(pose.playerId,pose);
});
socket.on("table:head", (event: HeadEvent) => world?.head(event));
socket.on("table:gesture", (event: TableGesture) => {
  playGesture(app, event);
  world?.gesture(event);
  if (world) world.play(event.playerId,event.gesture);
  else effects.play(event.gesture);
});

window.addEventListener("pointerdown", (event) => {
  if (privateTable && !(event.target instanceof Element && event.target.closest('[data-action="effects"]'))) effects.unlock();
  else gameAudio.unlock();
}, { capture: true });
window.addEventListener("keydown", (event) => {
  if (privateTable && !(event.target instanceof Element && event.target.closest('[data-action="effects"]'))) effects.unlock();
  else gameAudio.unlock();
}, { capture: true });
window.addEventListener("keydown", event => {
  if (event.key !== "Escape" || document.querySelector("dialog[open]")) return;
  const close = document.querySelector<HTMLElement>(".role-reveal-overlay .modal-close") ?? app?.querySelector<HTMLElement>(".modal-content .modal-close");
  close?.click();
  if (!close && uiState.roleConfigurationExpanded) {
    uiState.roleConfigurationExpanded = false;
    render();
  } else if (!close && uiState.mobileView !== "table") {
    uiState.mobileView = "table";
    render();
  }
});
window.addEventListener("pagehide", () => { commands.cancel(); voice.dispose(); gameAudio.dispose(); });
let lastTableProbe=0;
function checkClosedTable(){
  if(!privateTable || Date.now()-lastTableProbe<3000)return;lastTableProbe=Date.now();
  void fetch("/",{method:"HEAD",cache:"no-store",credentials:"same-origin"}).then(r=>{if(r.status===503&&r.headers.get("X-Avalon-Closed")==="1")window.location.replace("/");}).catch(()=>{});
}
document.addEventListener?.("visibilitychange", () => {
  if (privateTable && document.hidden) {
    readingCard = false;
    uiState.hidePrivateRole = true;
    render();
  }
  if (document.visibilityState === "visible") {
    if (!socket.connected) checkClosedTable();
    syncClock(true);
    if (!lean || !networkState.sessionReady) requestStateSync();
  }
});
socket.on("server:hello", (hello: { protocolVersion?: number; lean?: boolean }) => {
  lean = !!hello.lean;
  if (hello.protocolVersion !== PROTOCOL_VERSION) window.location.reload();
});

socket.on("table:closed",()=>window.location.replace("/"));
socket.on("connect", () => {
  const wasDisconnected = !!serverState.publicState && !networkState.serverConnected;
  networkState.markConnected();
  syncClock(true);

  if (serverState.identity) {
    networkState.sessionReady = false;
    if (networkState.pendingActions.has("room:rejoin")) {
      // The previous reconnect attempt may still be waiting for an ack. Keep
      // its idempotent request and retry it on the fresh socket instead of
      // letting the duplicate-event guard leave the session locked.
      commands.retry("room:rejoin");
      render();
      return;
    }
    emitAck("room:rejoin", authPayload(), (ack) => {
      if (!ack.ok) {
        if (ack.code === "UNCONFIRMED" && networkState.sessionReady) return;
        if (isSessionInvalid(ack.error ?? "", ack.code)) leaveLocal(ack.error);
        else showToast(ack.error ?? "重连尚未确认，正在继续核对。");
      } else {
        networkState.sessionReady = true;
        if (wasDisconnected) {
          showToast("已重新连接", "success");
        }
        ensureView();
        commands.resume();
        render();
      }
    });
  } else {
    networkState.sessionReady = true;
    commands.resume();
    render();
  }
});

socket.on("disconnect", (reason) => {
  readingCard = false;
  world?.closeCard();
  motion.reset();
  lean = false;
  networkState.clockGeneration++;
  networkState.clockInFlight = false;
  networkState.markDisconnected();
  networkState.showReconnectingIndicator = false;
  if (reason === "io server disconnect") {
    showToast("连接已断开");
  }
  render();
});

socket.on("access:required", () => window.location.reload());

socket.on("connect_error", (error) => {
  checkClosedTable();
  if ((error as Error & { data?: { code?: string } })?.data?.code === "ACCESS_REQUIRED") {
    window.location.reload();
    return;
  }
  networkState.markDisconnected();
  networkState.reconnectAttempts += 1;

  if (networkState.reconnectAttempts >= 3 && !networkState.showReconnectingIndicator) {
    networkState.showReconnectingIndicator = true;
    render();
  }
});

socket.on("room:frame", (frame: TableFrame) => {
  const view = restoreView(frame, serverState.publicState, serverState.privateState);
  if (!view) { requestStateSync(); return; }
  receiveState(view.room, view.personal);
});

socket.on("team:draft", (draft: TeamDraft) => {
  const state = serverState.publicState;
  if (!serverState.identity || state?.phase !== "team" || state.recovery || state.phaseId !== draft.phaseId) return;
  uiState.pendingQuestIndex = draft.questIndex;
  uiState.pendingTeam = new Set(draft.seats.map(seat => state.players[seat].id));
  render();
});

// The previous server sends the public and personal views separately.
socket.on("room:state", (state: PublicRoomState) => receiveState(state));
function receiveState(state: PublicRoomState, personal?: PrivatePlayerState) {
  const previousState = serverState.publicState;
  const applied = serverState.applyPublic(state);
  if (!applied.accepted) return;
  const personalUpdate = personal && serverState.applyPrivate(personal);
  // Entry snapshots can arrive before the join ack; defer their UI effects.
  if (!serverState.identity) return;
  if (!state.players.some(player => player.id === serverState.identity?.playerId)) { render(); return; }
  const stateChanged = applied.changed;
  const wasRecovering = applied.wasRecovering;
  if (previousState?.phaseId !== state.phaseId) { uiState.mobileView = "table"; uiState.leaderboard = null; localPeekPhaseId = ""; readingCard=false; }

  // Rejoining a finished game must not replay its victory animation.
  if (!previousState) {
    if (state.phase === "result" && state.winner) {
      uiState.lastGameResultKey = `${state.roomCode}:${state.winner}:${state.winnerReason}`;
    }
  }

  commands.phaseChanged();
  // The opening night is a ritual on the table itself; only a legacy reveal gets the modal.
  if (state.recovery || state.phase !== "reveal" || state.night) document.querySelector(".role-reveal-overlay")?.remove();
  if (state.phase !== "assassin") uiState.pendingAssassinTarget = null;
  if (state.phase === "lobby") uiState.lastGameResultKey = "";
  reconcilePendingTeam(state);
  // A withdrawal goes directly back to the same leader, without a vote result.
  if (state.phase === "team" && (previousState?.phase === "vote" || previousState?.phase === "mission")
    && previousState.leaderId === state.leaderId && previousState.questIndex === state.questIndex
    && previousState.rejectCount === state.rejectCount && !state.proposal.length) {
    uiState.pendingTeam = new Set(previousState.proposal);
    showToast("队长已撤销车队，重新组队。");
  }
  if (state.phase === "lobby") {
    uiState.expandedVoteRecords.clear();
    uiState.rulesPlayerCount = getTargetPlayerCount(state);
  }
  if (stateChanged || personalUpdate?.changed) render();
  maybeShowGameResult(state);
  if ((wasRecovering || (personalUpdate && !personalUpdate.hadRole)) &&
      !state.recovery && state.phase === "reveal" && !state.night && serverState.privateState?.role) {
    showRoleReveal(serverState.privateState);
  }
}

socket.on("player:privateState", (state: PrivatePlayerState) => {
  const { accepted, changed: stateChanged, hadRole } = serverState.applyPrivate(state);
  if (!accepted || !serverState.identity) return;

  if (!hadRole && state.role && serverState.publicState?.phase === "reveal" && !serverState.publicState.recovery && !serverState.publicState.night) {
    showRoleReveal(state);
  } else if (stateChanged) {
    render();
  }
});

socket.on("room:removed", (payload: { message?: string }) => {
  leaveForced(payload.message ?? "你已被移出房间。");
});

socket.on("room:dissolved", (payload: { message?: string }) => {
  leaveForced(payload.message ?? "房间已解散。");
});

socket.on("voice:policy", (policy: VoicePolicy) => voice.setPolicy(policy));

// The server pushes changes before acknowledging a command. Only retry a failed
// rejoin here. A small clock reply doubles as a check for missed room revisions.
window.setInterval(() => {
  if (!document.hidden && !networkState.sessionReady && !networkState.pendingActions.has("room:rejoin")) requestStateSync();
}, RECOVERY_INTERVAL_MS);
window.setInterval(() => {
  if (!document.hidden && serverState.identity) syncClock();
}, 60_000);

function syncClock(force = false): void {
  if (force) { networkState.clockGeneration++; networkState.clockInFlight = false; serverClock.forgetSamples(); }
  if (!socket.connected || networkState.clockInFlight) return;
  networkState.clockInFlight = true;
  const generation = ++networkState.clockGeneration;
  const sent = performance.now();
  const timer = window.setTimeout(() => { if (generation === networkState.clockGeneration) networkState.clockInFlight = false; }, 5000);
  socket.emit("clock:sync", {}, (reply?: ClockReply) => {
    if (generation !== networkState.clockGeneration) return;
    window.clearTimeout(timer);
    networkState.clockInFlight = false;
    if (reply && serverClock.sample(sent, reply)) {
      updateTimerDisplay();
      commands.resume();
      if (reply.revision !== undefined && reply.revision > (serverState.publicState?.revision ?? -1)) requestStateSync();
    }
  });
}

let timerAnimationFrame: number | null = null;
function scheduleTimerUpdate(): void {
  if (timerAnimationFrame !== null) return;

  function updateLoop(): void {
    updateTimerDisplay();
    timerAnimationFrame = window.requestAnimationFrame(updateLoop);
  }

  timerAnimationFrame = window.requestAnimationFrame(updateLoop);
}

scheduleTimerUpdate();
render();

function showPageTransition(callback: () => void): void {
  const transition = document.createElement("div");
  transition.className = "page-transition";
  document.body.appendChild(transition);

  setTimeout(() => {
    callback();
    transition.classList.add("leaving");
    setTimeout(() => {
      transition.remove();
    }, 650);
  }, 520);
}

function leaveForced(message: string): void {
  leaveLocal(message);
}

function leaveLocal(message?: string): void {
  commands.cancel();
  networkState.pendingActions.clear();
  closeSoundSettings();
  document.querySelectorAll(".role-reveal-overlay, .mission-result-overlay, .game-result-overlay").forEach(overlay => overlay.remove());
  clearSession();
  serverState.clear();
  localPeekPhaseId = "";
  uiState.resetSessionView();
  uiState.lastGameResultKey = "";
  render();
  if (message) showToast(message);
}

function instantStrike(): string {
  const state = serverState.publicState;
  const priv = serverState.privateState;
  if (!state?.tableRules || state.recovery || !priv?.canAssassinate || priv.role !== "assassin" ||
      lockedEvilWin(state) || ["lobby", "assassin", "result"].includes(state.phase)) return "";
  return `<div class="instant-strike" data-render-key="strike:${state.phaseId}">
    <select aria-label="刺杀目标" data-strike-target>
      <option value="">选择刺杀目标</option>
      ${state.players.filter(p => p.id !== priv.playerId).map(p =>
        `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join("")}
    </select>
    <button class="btn btn-danger" data-action="strike-now">${icon("target",16)}立即刺杀</button>
  </div>`;
}

function bindInstantStrike(root: HTMLElement) {
  const select = root.querySelector<HTMLSelectElement>("[data-strike-target]");
  const button = root.querySelector<HTMLButtonElement>("[data-action='strike-now']");
  if (!select || !button) return;
  button.onclick = () => {
    const target = serverState.publicState?.players.find(p => p.id === select.value);
    if (!target) { select.focus(); showToast("请先选择刺杀目标"); return; }
    if (!serverState.privateState?.canAssassinate || !ensureServerConnected()) return;
    if (!window.confirm(`立即刺杀「${target.name}」并结束本局？命中梅林反方胜，选错正方胜。`)) return;
    emitAck("assassin:choose", { ...authPayload(), targetId: target.id }, ackToast);
  };
}

function showRoleReveal(state: PrivatePlayerState): void {
  const sideClass = state.side === "good" ? "good" : state.side === "evil" ? "evil" : "";

  document.querySelector(".role-reveal-overlay")?.remove();
  const remainingMs = getTimerRemainingMs(serverState.publicState?.timer?.deadline ?? serverClock.now());
  const overlay = document.createElement("div");
  overlay.className = "role-reveal-overlay";
  overlay.innerHTML = `
    <div class="role-reveal-card ${sideClass}">
      ${state.role ? `<div class="identity-art">${portraitMarkup(rolePortraitCell(state.role, state.servantVariant), "reveal-art")}<div class="identity-seal">${icon("shield", 70)}</div></div>` : ""}
      <div class="reveal-copy">
        <p>你的身份</p>
        <h2 class="role-name-reveal">${escapeHtml(formatRoleName(state.roleName))}</h2>
        <div class="role-side-badge ${sideClass}">${FACTION_NAMES[state.side ?? "good"]}</div>
        <p>${escapeHtml(state.knowledgeInfo && serverState.publicState ? formatRoleKnowledgeInfo(state.knowledgeInfo, serverState.publicState.players) : formatRoleKnowledge(state.knowledge))}</p>
        ${instantStrike()}
        <div class="identity-countdown"><span>身份揭晓</span><strong data-phase-countdown>${Math.ceil(remainingMs / 1000)} 秒</strong></div>
        <div class="identity-progress"><div data-phase-progress style="width:100%"></div></div>
      </div>
    </div>
  `;
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-label", "你的身份");
  document.body.appendChild(overlay);
  bindInstantStrike(overlay);
  window.setTimeout(() => overlay.remove(), remainingMs);
  render();
}



function render(): void {
  renderEvents.reset();
  const identity = serverState.identity;
  const publicState = serverState.publicState;
  gameAudio.update(identity ? publicState : null, identity?.playerId ?? null, networkState.serverConnected);
  voice.updateContext(identity && publicState ? identity.roomCode : null, networkState.serverConnected);
  if (!identity || !publicState) {
    renderLanding();
    return;
  }

  const me = publicState.players.find((player) => player.id === identity?.playerId);
  if (!me) {
    clearSession();
    gameAudio.update(null, null, networkState.serverConnected);
    renderLanding();
    return;
  }

  renderGame(me.id);
}

function renderLanding(): void {
  readingCard=false;
  effects.guide();
  if (tavernRooms) {
    if (world && !world.inFoyer) {
      world.dispose();
      world = undefined;
    }
    patchHtml(app!, tavernFoyer(uiState.landingDraft, uiState.showWardrobe, fallbackOnly, !!serverState.identity));
    bindLandingActions();
    for (const event of networkState.pendingActions) disableActionButtons(event);
    syncWorld();
    return;
  }
  world?.dispose();
  world=undefined;
  patchHtml(app!, renderEntry({
    landingMode: uiState.landingMode, landingDraft: uiState.landingDraft, hasPreviousSession: !!serverState.identity, soundControls: privateTable ? "" : soundButton(gameAudio, "icon-btn"),
    dialogs: {
      rules: uiState.showRulesModal ? renderRulesModal(uiState.rulesPlayerCount) : "",
      gallery: uiState.showGalleryModal ? renderGalleryModal(uiState.gallerySide, uiState.galleryRole) : "",
      detail: uiState.showRoleDetailModal && uiState.selectedRoleForDetail ? renderRoleDetailModal(uiState.selectedRoleForDetail) : "",
      solo: uiState.showSoloModal ? renderSoloModal(uiState.soloPlayerCount) : "",
      share: uiState.showShareModal && serverState.publicState ? renderShareModal(serverState.publicState.roomCode, getShareLinks()) : "",
      dissolve: uiState.showDissolveConfirm ? renderDissolveConfirmModal() : "",
    },
  }));
  bindLandingActions();
  if(privateTable && networkState.serverConnected && !serverState.identity){
    const name=sessionStorage.getItem("avalon-first-nickname");
    if(name){sessionStorage.removeItem("avalon-first-nickname");const el=app!.querySelector<HTMLInputElement>("#nameInput");if(el){el.value=name;app!.querySelector<HTMLButtonElement>("[data-action=create]")?.click();}}
  }
}

let revealTimer: ReturnType<typeof setTimeout> | undefined;
function renderGame(myId: string): void {
  const state = serverState.publicState!;
  if (uiState.selectedQuestForDetail !== null && !getCompletedQuestDetails(state, uiState.selectedQuestForDetail)) uiState.selectedQuestForDetail = null;

  const guide = direction(state);
  const n = state.phase === "missionResult" && !state.recovery ? state.history.at(-1)?.cards?.length : 0;
  const wait = n && state.timer ? revealedAt(n) - phaseAge(state) : 0;
  const revealing = wait > 0 && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  clearTimeout(revealTimer);
  if (revealing) revealTimer = setTimeout(render, Math.ceil(wait)+20);
  effects.guide(revealing ? "shuffle" : guide?.cue, state.phaseId);
  const lobby = state.phase === "lobby";
  const result = state.phase === "result";
  const me = state.players.find(player => player.id === myId)!;
  const seated = mustSit(state.phase) || !!state.recovery || result;
  const playing = !result && (state.recovery || !["missionResult", "proposalResult"].includes(state.phase));
  const canWithdraw = !state.recovery && state.leaderId === myId && serverState.privateState?.canWithdraw &&
    (state.phase === "vote" || (state.phase === "mission" && !state.missionSubmitted.length && state.history.at(-1)?.forced));
  if (!lobby) uiState.showWardrobe = false;
  patchHtml(app!, `
    <div class="game-container inn-room" ${fallbackOnly?"data-flat":""} ${revealing ? "data-unfolding" : ""} data-render-key="game:${state.roomCode}" data-phase="${state.phase}" data-phase-id="${state.phaseId}">
      ${renderConnectionStatus()}
      <div class="inn-world" aria-hidden="true" data-render-key="world"></div>
      <header class="inn-header" data-render-key="header">
        <div class="inn-logo">${icon("tavern", 26)}<strong>阿瓦隆酒馆</strong>
          ${privateTable ? "" : `<small>${escapeHtml(state.roomCode)}</small>`}
        </div>
        <nav class="room-tabs inn-nav" aria-label="房间视图">
          <button data-view="table" aria-pressed="${uiState.mobileView === "table"}">${icon("crown")}${result ? "结算" : "圆桌"}</button>
          <button data-view="identity" aria-pressed="${uiState.mobileView === "identity"}">${icon("shield")}${lobby ? "配置" : "身份"}</button>
          <button data-view="records" aria-pressed="${uiState.mobileView === "records"}">${icon("users")}${lobby ? "玩家" : "记录"}</button>
        </nav>
        <div class="inn-tools">
          ${lobby ? `<button class="inn-change" data-action="wardrobe" title="换造型" aria-label="换造型">${icon("shirt",19)}<span>换造型</span></button>` : ""}
          ${privateTable?"":'<button class="icon-btn" data-action="show-share" title="分享房间" aria-label="分享房间">'+icon("share")+'</button>'}
          <button class="icon-btn" data-action="show-rules" title="游戏规则" aria-label="游戏规则">${icon("rules",20)}</button>
          <button class="icon-btn" data-action="show-gallery" title="角色典藏馆" aria-label="角色典藏馆">${icon("gallery",20)}</button>
          ${fallbackOnly ? "" : displayButton()}
          ${privateTable && fallbackOnly ? `<button class="icon-btn" data-action="effects" aria-pressed="${effects.enabled}" title="${effects.enabled ? "关闭" : "开启酒保与动作"}音效" aria-label="动作音效">${icon(effects.enabled ? "volume" : "muted",20)}</button>` : ""}
          ${privateTable ? "" : soundButton(gameAudio, "icon-btn") + voice.headerButton()}
          <button class="icon-btn" data-action="leave" title="离开房间" aria-label="离开房间">${icon("leave",20)}</button>
        </div>
      </header>
      <main class="inn-main" data-render-key="workspace" data-mobile-view="${uiState.mobileView}">
        <aside class="inn-book inn-identity" data-render-key="identity">
          ${lobby && state.tableRules ? ruleEditor(state.tableRules, me.isHost) : ""}
          ${state.phase === "assassin" ? "" : renderRoleConfiguration(state)}
          ${renderRolePanel()}
          ${state.phase === "assassin" ? views.renderDisclosedRoles(state) : ""}
        </aside>
        <section class="inn-play">
          ${lobby ? "" : `<div class="inn-quests">
            <strong class="good-text">${FACTION_NAMES.good} <b>${state.score.success}</b></strong>
            ${renderQuestTrack()}
            <strong class="evil-text"><b>${state.score.fail}</b> ${FACTION_NAMES.evil}</strong>
          </div>`}
          ${renderRoundTable(myId)}
          ${tavernRooms && lobby ? `<button class="foyer-invite" data-action="show-share" data-room-code="${escapeHtml(state.roomCode)}" aria-label="邀请好友，房间码 ${escapeHtml(state.roomCode)}">
            ${icon("share",15)}<span>房间码</span><b>${escapeHtml(state.roomCode)}</b>
          </button>` : ""}
          <aside class="inn-actions" data-render-key="actions">
            ${!playing && !result ? renderTimerBanner() : ""}
            ${renderActionPanel(myId)}
            ${readingCard && state.night?.step !== "peek" ? '<button class="btn btn-primary" data-action="finish-peek">收起</button>' : ""}
            ${state.phase === "reveal" ? "" : instantStrike()}
            ${canWithdraw ? `<button class="btn btn-secondary" data-action="withdraw" title="撤回提案并清空本次选票">${icon("restart")}撤销车队</button>` : ""}
          </aside>
          ${playing && !seated ? tavernControls() : ""}
        </section>
        <aside class="inn-book inn-records" data-render-key="records">
          ${uiState.leaderboard ? renderLeaderboard(uiState.leaderboard, me.name) : lobby ? renderLobbyRoster(myId) : renderHistoryPanel()}
          ${!uiState.leaderboard && lobby && me.isHost ? `<button class="btn btn-danger" data-action="dissolve">${state.tableRules && !tavernRooms ? "清空圆桌" : "解散房间"}</button>` : ""}
        </aside>
      </main>
    </div>
    ${uiState.showWardrobe ? wardrobe(me.avatar ?? avatarForSeat(me.position)) : ""}
    ${uiState.showRulesModal ? (state.tableRules ? renderTableRules(state.tableRules) : renderRulesModal(uiState.rulesPlayerCount)) : ""}
    ${uiState.showGalleryModal ? renderGalleryModal(uiState.gallerySide, uiState.galleryRole) : ""}
    ${uiState.showShareModal ? renderShareModal(state.roomCode, getShareLinks(), privateTable && !tavernRooms) : ""}
    ${uiState.showDissolveConfirm ? renderDissolveConfirmModal() : ""}
    ${uiState.showLeaveConfirm ? renderLeaveConfirmModal(state.roomCode) : ""}
    ${uiState.showRoleDetailModal && uiState.selectedRoleForDetail ? renderRoleDetailModal(uiState.selectedRoleForDetail) : ""}
    ${uiState.selectedQuestForDetail !== null ? renderQuestDetailModal(uiState.selectedQuestForDetail) : ""}
  `);

  motion.setRules({ seated, free: !seated });
  if (networkState.serverConnected) motion.sync(myId, state.players);
  syncWorld();
  bindGameActions(myId);
  bindInstantStrike(app!);
  voice.bind(app!, renderEvents.signal);
  voice.refresh();
  for (const event of networkState.pendingActions) disableActionButtons(event);
}

function renderRoleConfiguration(state: PublicRoomState): string {
  return views.renderRoleConfiguration(viewContext(), state);
}

function renderQuestTrack(): string {
  return views.renderQuestTrack(viewContext());
}

function renderConnectionStatus(): string {
  if (!networkState.showReconnectingIndicator && networkState.serverConnected) return "";

  if (networkState.showReconnectingIndicator && !networkState.serverConnected) {
    return `
      <div class="connection-status reconnecting">
        <span class="status-icon">⚠️</span>
        <span class="status-text">正在重连服务器...</span>
        <span class="status-attempt">(尝试 ${networkState.reconnectAttempts})</span>
      </div>
    `;
  }

  return "";
}

function renderTimerBanner(): string {
  const publicState = serverState.publicState;
  const timer = publicState?.timer;
  if (!timer) return "";
  const remainingMs = getTimerRemainingMs(timer.deadline);
  const remainingSeconds = Math.ceil(remainingMs / 1000);
  const progress = Math.max(0, Math.min(100, (remainingMs / timer.durationMs) * 100));
  const isUrgent = remainingMs <= 10_000 && !["reveal", "proposalResult", "missionResult"].includes(timer.kind);
  const speaker = timer.speakerId ? publicState?.players.find((player) => player.id === timer.speakerId) : null;
  const label = timer.kind === "speech" && speaker ? `${speaker.name} 发言` : timer.label;

  return `
    <div class="game-timer ${isUrgent ? "urgent" : ""}" data-timer-deadline="${timer.deadline}" data-timer-duration="${timer.durationMs}">
      <div class="game-timer-main">
        <span class="game-timer-label">${escapeHtml(label)}</span>
        <span class="game-timer-time">${formatTimerSeconds(remainingSeconds)}</span>
      </div>
      <div class="game-timer-track">
        <div class="game-timer-fill" style="width: ${progress}%"></div>
      </div>
    </div>
  `;
}

function updateTimerDisplay(): void {
  const timer = serverState.publicState?.timer;
  const element = document.querySelector<HTMLElement>(".game-timer");
  if (!timer || !element) return;

  const remainingMs = getTimerRemainingMs(timer.deadline);
  const remainingSeconds = Math.ceil(remainingMs / 1000);
  const progress = Math.max(0, Math.min(100, (remainingMs / timer.durationMs) * 100));
  element.classList.toggle("urgent", remainingMs <= 10_000 && !["reveal", "proposalResult", "missionResult"].includes(timer.kind));
  element.querySelector<HTMLElement>(".game-timer-time")!.textContent = formatTimerSeconds(remainingSeconds);
  element.querySelector<HTMLElement>(".game-timer-fill")!.style.width = `${progress}%`;
  document.querySelectorAll<HTMLElement>("[data-phase-countdown]").forEach(label => { label.textContent = `${remainingSeconds} 秒`; });
  document.querySelectorAll<HTMLElement>("[data-phase-progress]").forEach(bar => { bar.style.width = `${progress}%`; });
}


function formatTimerSeconds(seconds: number): string {
  const safeSeconds = Math.max(0, seconds);
  const minutes = Math.floor(safeSeconds / 60);
  const remainder = safeSeconds % 60;
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}

function renderRoundTable(myId: string): string {
  return views.renderRoundTable(viewContext(), myId, renderTimerBanner());
}

function renderRolePanel(): string {
  return views.renderRolePanel(viewContext());
}

function renderLobbyRoster(myId: string): string {
  return views.renderLobbyRoster(viewContext(), myId);
}

function renderActionPanel(myId: string): string {
  return views.renderActionPanel(viewContext(), myId);
}

function renderHistoryPanel(): string {
  return views.renderHistoryPanel(viewContext());
}


function renderQuestDetailModal(questIndex: number): string {
  return views.renderQuestDetailModal(viewContext(), questIndex);
}

function randomName() {
  const pick = (letters: string) => letters[Math.floor(Math.random() * letters.length)];
  return (tavernRooms ? pick("季叶谢林温沈白方江顾周苏许秦柳宋陆萧") : "") +
    pick("星青长北云暮江月凌夜") + pick("河禾风辰舟雪岚霜川影");
}

function bindLandingActions(): void {
  bindDisplay(app!, renderEvents.signal, privateTable ? effects : undefined);
  bindAvatarPicker(app!, renderEvents.signal, avatar => {
    saveAvatar(avatar);
    if (tavernRooms) { uiState.showWardrobe = false; render(); }
  });
  listen(app!.querySelector("[data-action=wardrobe]"), "click", () => {
    uiState.showWardrobe = true;
    render();
  });
  listen(app!.querySelector("#seat-form"), "submit", event => {
    event.preventDefault();
    const join = tavernRooms && (readInput("#roomInput") || document.activeElement?.id === "roomInput");
    app!.querySelector<HTMLButtonElement>(join ? "[data-action=join]" : "[data-action=create]")?.click();
  });
  app!.querySelectorAll<HTMLInputElement>("#nameInput, #joinNameInput").forEach(input => {
    listen(input, "input", () => { uiState.landingDraft.name = input.value; });
  });
  listen(app!.querySelector<HTMLInputElement>("#roomInput"), "input", event => {
    uiState.landingDraft.roomCode = (event.target as HTMLInputElement).value;
  });
  app!.querySelectorAll<HTMLInputElement>("[name=playerCount]").forEach(input => {
    listen(input, "change", () => { uiState.landingDraft.count = input.value; });
  });
  app!.querySelectorAll<HTMLButtonElement>("[data-random-name]").forEach(button => {
    listen(button, "click", () => {
      uiState.landingDraft.name = randomName();
      render();
    });
  });
  app!.querySelectorAll<HTMLElement>("[data-entry-mode]").forEach(button => {
    listen(button, "click", () => {
      uiState.landingMode = button.dataset.entryMode === "join" ? "join" : "create";
      render();
    });
  });
  listen(app!.querySelector("[data-action='create']"), "click", () => {
    const name = requireInput("#nameInput", "请输入你的名字");
    if (!name) return;
    const targetPlayerCount = readNumberInput("[name=playerCount]:checked", 5);
    emitAck("room:create", { name, targetPlayerCount, avatar: savedAvatar() }, (ack) => {
      const { roomCode, playerId, sessionToken } = ack;
      if (ack.ok && roomCode && playerId && sessionToken) {
        enterTable({ roomCode, playerId, sessionToken, name });
      } else {
        showToast(ack.error ?? "创建房间失败");
      }
    });
  });

  listen(app!.querySelector("[data-action='join']"), "click", () => {
    const nameField = tavernRooms ? "#nameInput" : "#joinNameInput";
    const name = readInput(nameField);
    const roomCode = readInput("#roomInput").toUpperCase();
    if (!name && !roomCode) {
      showToast("请输入你的名字和房间代码");
      app!.querySelector<HTMLInputElement>(nameField)?.focus();
      return;
    }
    if (!name) {
      showToast("请输入你的名字");
      app!.querySelector<HTMLInputElement>(nameField)?.focus();
      return;
    }
    if (!roomCode || (tavernRooms && !/^[0-9A-F]{8}$/.test(roomCode))) {
      showToast(roomCode ? "房间码为 8 位数字或字母 A–F" : "请输入房间码");
      app!.querySelector<HTMLInputElement>("#roomInput")?.focus();
      return;
    }
    emitAck("room:join", { roomCode, name, avatar: savedAvatar() }, (ack) => {
      const joinedRoomCode = ack.roomCode;
      const { playerId, sessionToken } = ack;
      if (ack.ok && joinedRoomCode && playerId && sessionToken) {
        enterTable({ roomCode: joinedRoomCode, playerId, sessionToken, name });
      } else {
        showToast(ack.error ?? "加入房间失败");
      }
    });
  });

  listen(app!.querySelector("[data-action='rejoin']"), "click", () => {
    if (!serverState.identity) return;
    showPageTransition(() => {
      emitAck("room:rejoin", authPayload(), (ack) => {
        if (!ack.ok) {
          if (isSessionInvalid(ack.error ?? "", ack.code)) leaveLocal(ack.error);
          else showToast(ack.error ?? "重连尚未确认，请稍后重试。");
        } else {
          networkState.sessionReady = true;
          commands.resume();
          ensureView();
          render();
        }
      });
    });
  });

  listen(app!.querySelector("[data-action='show-rules']"), "click", () => {
    uiState.showRulesModal = true;
    render();
  });

  listen(app!.querySelector("[data-action='show-gallery']"), "click", () => {
    uiState.showGalleryModal = true;
    render();
  });

  listen(app!.querySelector("[data-action='show-share']"), "click", () => {
    uiState.showShareModal = true;
    render();
  });

  bindSoundSettings(app!, gameAudio, renderEvents.signal);

  listen(app!.querySelector("[data-action='solo']"), "click", () => {
    uiState.soloPlayerCount = Number(uiState.landingDraft.count);
    uiState.showSoloModal = true;
    render();
  });

  listen(app!.querySelector("[data-action='solo-start']"), "click", () => {
    const name = uiState.landingDraft.name.trim() || "测试玩家";
    const targetPlayerCount = uiState.soloPlayerCount;
    emitAck("room:create", { name, targetPlayerCount, avatar: savedAvatar() }, (ack) => {
      const { roomCode, playerId, sessionToken } = ack;
      if (ack.ok && roomCode && playerId && sessionToken) {
        uiState.showSoloModal = false;
        render();
        const hostAuth = {
          roomCode,
          playerId,
          sessionToken,
        };
        showPageTransition(() => {
          setIdentity({ roomCode, playerId, sessionToken, name });
          emitAck("room:addAI", { ...hostAuth, count: targetPlayerCount - 1 }, (botAck) => {
            if (!botAck.ok) {
              showToast(botAck.error ?? "添加 AI 失败");
              return;
            }
            emitAck("room:start", hostAuth, ackToast);
          });
        });
      } else {
        showToast(ack.error ?? "创建失败");
      }
    });
  });

  bindModalActions();
}

function showLeaderboard(page: number): void {
  if (!ensureServerConnected()) return;
  const request = uiState.leaderboard = { page };
  render();
  socket.timeout(6000).emit("leaderboard:get", { page }, (error: Error | null, reply?: Ack & LeaderboardPage) => {
    // A slow response must not reopen the board after a tab, room or phase change.
    if (uiState.leaderboard !== request) return;
    uiState.leaderboard = !error && reply?.ok ? { page, result: reply } : { page, failed: true };
    render();
  });
}

function bindGameActions(myId: string): void {
  bindDisplay(app!, renderEvents.signal, privateTable ? effects : undefined);
  listen(app!.querySelector("[data-stand]"),"click",()=>motion.stand());
  const priv = serverState.privateState;
  app!.querySelectorAll<HTMLButtonElement>(".room-tabs [data-view]").forEach(button => listen(button, "click", () => {
    const view = button.dataset.view;
    if (view !== "table" && view !== "identity" && view !== "records") return;
    uiState.mobileView = view;
    uiState.leaderboard = null;
    render();
    window.scrollTo(0, 0);
  }));
  app!.querySelectorAll<HTMLButtonElement>("[data-leaderboard]").forEach(button => listen(button, "click", () => {
    if (button.dataset.leaderboard === "back") {
      uiState.leaderboard = null;
      render();
    } else {
      showLeaderboard(Number(button.dataset.leaderboard));
    }
    window.scrollTo(0, 0);
  }));

  listen(app!.querySelector("[data-action='effects']"), "click", async () => {
    try {
      await effects.toggle();
      render();
    } catch {
      showToast("当前浏览器无法播放动作音效。");
    }
  });
  listen(app!.querySelector("[data-action='wardrobe']"), "click", () => {
    uiState.showWardrobe = true;
    render();
  });
  bindAvatarPicker(app!, renderEvents.signal, avatar => {
    if (!ensureServerConnected()) return;
    emitAck("player:avatar", { ...authPayload(), avatar }, ack => {
      if (ack.ok) {
        saveAvatar(avatar);
        uiState.showWardrobe = false;
      } else ackToast(ack);
      render();
    });
  });
  listen(app!.querySelector("[data-action='withdraw']"), "click", () => {
    if (!priv?.canWithdraw || !ensureServerConnected()) return;
    emitAck("team:withdraw", authPayload(), ackToast);
  });

  listen(app!.querySelector("[data-action='toggle-private']"), "click", () => {
    uiState.hidePrivateRole = !uiState.hidePrivateRole;
    render();
  });

  app!.querySelectorAll("[data-action='show-share']").forEach(button => listen(button, "click", () => {
    uiState.showShareModal = true;
    render();
  }));

  listen(app!.querySelector("[data-action='show-rules']"), "click", () => {
    uiState.showRulesModal = true;
    render();
  });

  listen(app!.querySelector("[data-action='show-gallery']"), "click", () => {
    uiState.showGalleryModal = true;
    render();
  });

  bindSoundSettings(app!, gameAudio, renderEvents.signal);

  listen(app!.querySelector("[data-action='show-own-role']"), "click", () => {
    showOwnRoleDetail();
  });

  listen(app!.querySelector("[data-action='show-own-role']"), "keydown", (event) => {
    const keyboardEvent = event as KeyboardEvent;
    if (keyboardEvent.key !== "Enter" && keyboardEvent.key !== " ") return;
    keyboardEvent.preventDefault();
    showOwnRoleDetail();
  });

  listen(app!.querySelector("[data-action='leave']"), "click", () => {
    uiState.showLeaveConfirm = true;
    render();
  });
  listen(app!.querySelector("[data-action='leave-confirm']"), "click", () => {
    if (!serverState.identity) return;
    if (!ensureServerConnected()) return;
    const payload = authPayload();
    emitAck("room:leave", payload, (ack) => {
      if (ack.ok) {
        leaveLocal("已离开房间。");
        return;
      }
      showToast(ack.error ?? "离开房间失败");
      requestStateSync(true);
      render();
    });
  });

  listen(app!.querySelector("[data-action='start']"), "click", () => {
    if (!ensureServerConnected()) return;
    emitAck("room:start", authPayload(), ackToast);
  });

  listen(app!.querySelector("[data-action='ready']"), "click", () => {
    if (!ensureServerConnected()) return;
    const me = serverState.publicState!.players.find((player) => player.id === myId);
    if (!me) return;
    const nextReady = !me.ready;
    emitAck("player:setReady", { ...authPayload(), ready: nextReady }, (ack) => {
      if (!ack.ok) {
        showToast(ack.error ?? "准备失败");
      }
    });
  });

  listen(app!.querySelector("[data-private-save]"),"click",()=>{try{const n=serverState.publicState!.targetPlayerCount;emitAck("room:setPlayerCount",{...authPayload(),targetPlayerCount:n,tableRules:readEditor(n)},ackToast);}catch(e){showToast(e instanceof Error?e.message:"规则不正确");}});
  listen(app!.querySelector("#private-custom"),"input",()=>{const el=app!.querySelector<HTMLSelectElement>("#private-preset");if(el)el.value="custom";});
  listen(app!.querySelector("#lobbyPlayerCount"), "change", (event) => {
    if (!ensureServerConnected()) {
      render();
      return;
    }
    const targetPlayerCount = parseInt((event.target as HTMLSelectElement).value, 10);
    uiState.rulesPlayerCount = targetPlayerCount;
    emitAck("room:setPlayerCount", { ...authPayload(), targetPlayerCount }, ackToast);
  });

  listen(app!.querySelector("[data-action='review']"), "click", () => {
    uiState.mobileView = "records";
    render();
    window.scrollTo(0, 0);
  });
  listen(app!.querySelector("[data-action='restart']"), "click", () => {
    if (!ensureServerConnected()) return;
    emitAck("room:restart", authPayload(), ackToast);
  });

  listen(app!.querySelector("[data-action='dissolve']"), "click", () => {
    if (!ensureServerConnected()) return;
    uiState.showDissolveConfirm = true;
    render();
  });

  listen(app!.querySelector("[data-action='propose']"), "click", () => {
    if (!ensureServerConnected()) return;
    emitAck("team:propose", { ...authPayload(), team: [...uiState.pendingTeam], questIndex: uiState.pendingQuestIndex }, ackToast);
  });

  listen(app!.querySelector("[data-action='vote-yes']"), "click", () => {
    if (!ensureServerConnected()) return;
    effects.play("switch");
    emitAck("vote:submit", { ...authPayload(), approved: true }, ackToast);
  });

  listen(app!.querySelector("[data-action='vote-no']"), "click", () => {
    if (!ensureServerConnected()) return;
    effects.play("switch");
    emitAck("vote:submit", { ...authPayload(), approved: false }, ackToast);
  });

  listen(app!.querySelector("[data-action='mission-success']"), "click", () => {
    if (!ensureServerConnected()) return;
    effects.play("card");
    emitAck("mission:submit", { ...authPayload(), failed: false }, ackToast);
  });

  listen(app!.querySelector("[data-action='mission-fail']"), "click", () => {
    if (!ensureServerConnected()) return;
    effects.play("card");
    emitAck("mission:submit", { ...authPayload(), failed: true }, ackToast);
  });

  listen(app!.querySelector("[data-action='end-speech']"), "click", () => {
    if (!ensureServerConnected()) return;
    emitAck("speech:end", authPayload(), (ack) => {
      if (!ack.ok) {
        showToast(ack.error ?? "结束发言失败", "error");
      }
    });
  });

  listen(app!.querySelector('[data-action="finish-peek"]'), "click", finishPeek);
  // The opening night: the same four gestures from the panel buttons and from the face-down card.
  for (const action of ["peek", "bow", "rise", "lower"] as const) {
    app!.querySelectorAll<HTMLElement>(`[data-action='${action}']`).forEach(element => {
      const perform = () => {
        if (action === "peek") {
          if (!nightActionOpen(viewContext(), serverState.identity?.playerId ?? "", action)) return;
          uiState.mobileView = "table";
          if (world) {
            if (!world.revealCard()) { render(); world.revealCard(); }
          } else {
            readingCard = true;
            render();
          }
          return;
        }
        sendNightAct(action);
      };
      listen(element, "click", perform);
      if (element.getAttribute("role") !== "button") return;
      listen(element, "keydown", event => {
        const keyboardEvent = event as KeyboardEvent;
        if (keyboardEvent.key !== "Enter" && keyboardEvent.key !== " ") return;
        keyboardEvent.preventDefault();
        perform();
      });
    });
  }

  listen(app!.querySelector("[data-action='draw-gun']"), "click", () => {
    if (!serverState.privateState?.canDraw || !ensureServerConnected()) return;
    if (!window.confirm("左轮掏出来就收不回去：打中梅林，藏锋者立刻获胜；打错人，枪会炸膛。确定现在掏枪吗？")) return;
    emitAck("gun:draw", authPayload(), ackToast);
  });

  app!.querySelectorAll<HTMLButtonElement>("[data-add-npc]").forEach(btn => {
    listen(btn, "click", () => {
      if (!ensureServerConnected()) return;
      emitAck("room:addAI", { ...authPayload(), count: Number(btn.dataset.addNpc) }, ackToast);
    });
  });

  app!.querySelectorAll("[data-kick]").forEach((btn) => {
    listen(btn, "click", () => {
      if (!ensureServerConnected()) return;
      const targetId = (btn as HTMLElement).dataset.kick;
      emitAck("player:kick", { ...authPayload(), targetId }, ackToast);
    });
  });

  app!.querySelectorAll("[data-copy]").forEach((btn) => {
    listen(btn, "click", async () => {
      const url = (btn as HTMLElement).dataset.copy ?? "";
      try {
        await navigator.clipboard.writeText(url);
        showToast("链接已复制！", "success");
      } catch {
        window.prompt("请复制酒馆链接", url);
      }
    });
  });

  app!.querySelectorAll("[data-copy-code]").forEach((btn) => {
    listen(btn, "click", async () => {
      const code = (btn as HTMLElement).dataset.copyCode ?? "";
      try {
        await navigator.clipboard.writeText(code);
        showToast("房间码已复制！", "success");
      } catch {
        window.prompt("请复制房间码", code);
      }
    });
  });

  // Player selection for team proposal
  if (priv?.canPropose) {
    app!.querySelectorAll("[data-quest-index]").forEach((btn) => {
      listen(btn, "click", () => {
        const nextQuestIndex = Number((btn as HTMLElement).dataset.questIndex);
        if (!Number.isInteger(nextQuestIndex) || nextQuestIndex === uiState.pendingQuestIndex || networkState.pendingActions.has("team:propose")) return;
        uiState.pendingQuestIndex = nextQuestIndex;
        uiState.pendingTeam = new Set([...uiState.pendingTeam].slice(0, getTeamSizeForDisplay(nextQuestIndex)));
        shareTeamDraft();
        render();
      });
    });

    app!.querySelectorAll(".player-card").forEach(card => listen(card, "click", () => toggleTeamPlayer((card as HTMLElement).dataset.playerId)));
    app!.querySelectorAll<HTMLElement>("[data-team-player]").forEach(button => listen(button, "click", () => toggleTeamPlayer(button.dataset.teamPlayer)));
  }

  // Player selection for assassination
  if (serverState.publicState?.phase === "assassin" && priv?.canAssassinate) {
    app!.querySelectorAll(".player-card").forEach((card) => {
      listen(card, "click", () => {
        const targetId = (card as HTMLElement).dataset.playerId;
        if (!targetId || serverState.publicState?.phase !== "assassin" || targetId === myId || serverState.publicState.revealedRoles.some(role => role.playerId === targetId)) return;

        uiState.pendingAssassinTarget = uiState.pendingAssassinTarget === targetId ? null : targetId;
        render();
      });
    });
    listen(app!.querySelector("[data-action='assassinate']"), "click", () => {
      if (serverState.publicState?.phase !== "assassin" || !serverState.privateState?.canAssassinate || !uiState.pendingAssassinTarget || !ensureServerConnected()) return;
      emitAck("assassin:choose", { ...authPayload(), targetId: uiState.pendingAssassinTarget }, ackToast);
    });
  }

  app!.querySelectorAll<HTMLElement>(".player-card[role='button']").forEach((card) => {
    listen(card, "keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        card.click();
        app!.querySelector<HTMLElement>(`.player-card[data-player-id="${card.dataset.playerId}"]`)?.focus();
      }
    });
  });

  bindModalActions();
}

function toggleTeamPlayer(playerId?: string): void {
  const state = serverState.publicState;
  if (!playerId || state?.phase !== "team" || state.leaderId !== serverState.identity?.playerId || !serverState.privateState?.canPropose || networkState.pendingActions.has("team:propose")) return;
  const player = state.players.find(candidate => candidate.id === playerId);
  if (!player || (!state.tableRules && !player.connected)) {
    showToast("不能选择已断线玩家");
    return;
  }
  if (uiState.pendingTeam.has(playerId)) uiState.pendingTeam.delete(playerId);
  else if (uiState.pendingTeam.size < getTeamSizeForDisplay(uiState.pendingQuestIndex)) uiState.pendingTeam.add(playerId);
  else return;
  shareTeamDraft();
  render();
}

function shareTeamDraft(): void {
  const state = serverState.publicState;
  if (!socket.connected || !networkState.sessionReady || state?.phase !== "team" ||
      state.leaderId !== serverState.identity?.playerId || !serverState.privateState?.canPropose) return;
  const draft: TeamDraft = {
    phaseId: state.phaseId,
    questIndex: uiState.pendingQuestIndex,
    seats: [...uiState.pendingTeam].map(id => state.players.findIndex(player => player.id === id)),
  };
  socket.emit("team:draft", draft, (ack: Ack) => {
    if (!ack.ok && serverState.publicState?.phaseId === draft.phaseId) requestStateSync();
  });
}

function showOwnRoleDetail(): void {
  const privateState = serverState.privateState;
  if (!privateState?.roleName) return;
  uiState.showRulesModal = false;
  uiState.showGalleryModal = false;
  uiState.showShareModal = false;
  uiState.showDissolveConfirm = false;
  uiState.showRoleDetailModal = true;
  uiState.selectedRoleForDetail = privateState.role === "servant" && privateState.servantVariant === "female" ? "亚瑟的忠臣（女性）" : privateState.roleName;
  uiState.roleDetailReturnTo = null;
  render();
}

function bindModalActions(): void {
  app!.querySelectorAll<HTMLElement>("[data-modal-panel]").forEach(panel => listen(panel, "click", event => event.stopPropagation()));
  app!.querySelectorAll<HTMLDetailsElement>("[data-vote-record]").forEach(details => listen(details, "toggle", () => {
    const recordId = details.dataset.voteRecord!;
    if (details.open) uiState.expandedVoteRecords.add(recordId);
    else uiState.expandedVoteRecords.delete(recordId);
  }));
  listen(app!.querySelector("#soloPlayerCount"), "change", event => {
    const count = Number((event.target as HTMLSelectElement).value);
    if (!Number.isInteger(count) || count < 5 || count > 10) return;
    uiState.soloPlayerCount = count;
    render();
  });
  listen(app!.querySelector("[data-action='toggle-role-configuration']"), "click", () => {
    uiState.roleConfigurationExpanded = !uiState.roleConfigurationExpanded;
    render();
  });
  app!.querySelectorAll<HTMLElement>("[data-role-detail]").forEach(card => listen(card, "click", () => {
    uiState.roleConfigurationExpanded = false;
    uiState.selectedRoleForDetail = card.dataset.roleDetail ?? null;
    uiState.showRoleDetailModal = !!uiState.selectedRoleForDetail;
    uiState.roleDetailReturnTo = null;
    render();
  }));
  const dialogs = app!.querySelectorAll<HTMLElement>(".modal-content");
  dialogs.forEach(dialog => {
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-label", dialog.querySelector("h2")?.textContent ?? "对话框");
    dialog.querySelector(".modal-close")?.setAttribute("aria-label", "关闭");
  });
  const dialog = dialogs[dialogs.length - 1];
  const elapsed = dialogMotion.update(dialog?.getAttribute("aria-label") ?? null);
  if (dialog?.parentElement && elapsed !== null && !animatedDialogs.has(dialog.parentElement)) {
    animatedDialogs.add(dialog.parentElement);
    dialog.parentElement.classList.add("dialog-entering");
    dialog.parentElement.style.setProperty("--dialog-offset", `-${elapsed}ms`);
  }
  app!.querySelectorAll("[data-action='leave-cancel']").forEach(button => listen(button, "click", () => {
    uiState.showLeaveConfirm = false;
    render();
  }));
  app!.querySelectorAll<HTMLElement>("[data-gallery-side]").forEach(button => listen(button, "click", () => {
    uiState.gallerySide = button.dataset.gallerySide ?? "all";
    render();
  }));
  app!.querySelectorAll("[data-action='close-modal']").forEach((btn) => {
    listen(btn, "click", () => {
      uiState.showWardrobe = false;
      uiState.showRulesModal = false;
      uiState.showGalleryModal = false;
      uiState.showShareModal = false;
      uiState.showDissolveConfirm = false;
      uiState.showLeaveConfirm = false;
      uiState.showSoloModal = false;
      uiState.selectedQuestForDetail = null;
      if (uiState.showRoleDetailModal && uiState.roleDetailReturnTo) {
        uiState.showRoleDetailModal = false;
        uiState.selectedRoleForDetail = null;
        uiState.showRulesModal = uiState.roleDetailReturnTo === "rules";
        uiState.showGalleryModal = uiState.roleDetailReturnTo === "gallery";
        uiState.roleDetailReturnTo = null;
      } else {
        uiState.showRoleDetailModal = false;
        uiState.selectedRoleForDetail = null;
        uiState.roleDetailReturnTo = null;
      }
      render();
    });
  });

  listen(app!.querySelector("#rulePlayerCount"), "change", (e) => {
    uiState.rulesPlayerCount = parseInt((e.target as HTMLSelectElement).value);
    render();
  });

  app!.querySelectorAll("[data-action='dissolve-cancel']").forEach((btn) => {
    listen(btn, "click", () => {
      uiState.showDissolveConfirm = false;
      render();
    });
  });

  listen(app!.querySelector("[data-action='dissolve-confirm']"), "click", () => {
    uiState.showDissolveConfirm = false;
    emitAck("room:dissolve", authPayload(), (ack) => {
      if (ack.ok) {
        leaveForced("房间已解散。");
      } else {
        showToast(ack.error ?? "解散房间失败");
      }
    });
  });

  app!.querySelectorAll(".role-tag.clickable").forEach((btn) => {
    listen(btn, "click", (e) => {
      e.stopPropagation();
      const roleName = (btn as HTMLElement).dataset.role;
      if (roleName) {
        uiState.showRulesModal = false;
        uiState.showRoleDetailModal = true;
        uiState.selectedRoleForDetail = roleName;
        uiState.roleDetailReturnTo = "rules";
        render();
      }
    });
  });

  app!.querySelectorAll<HTMLElement>("[data-gallery-step]").forEach(button => {
    listen(button, "click", () => {
      uiState.galleryRole = button.dataset.galleryStep ?? "";
      render();
    });
  });
  app!.querySelectorAll(".role-card-gallery").forEach((card) => {
    listen(card, "click", () => {
      const roleName = (card as HTMLElement).dataset.role;
      if (roleName && card.hasAttribute("aria-pressed")) {
        uiState.galleryRole = roleName;
        render();
        return;
      }
      if (roleName) {
        uiState.showGalleryModal = false;
        uiState.showRoleDetailModal = true;
        uiState.selectedRoleForDetail = roleName;
        uiState.roleDetailReturnTo = "gallery";
        render();
      }
    });
  });

  app!.querySelectorAll<HTMLElement>(".history-vote-result[data-vote-details]").forEach((bar) => {
    listen(bar, "mouseenter", () => {
      try {
        const details = JSON.parse(bar.dataset.voteDetails!) as { playerId: string; approved: boolean }[];
        for (const vote of details) {
          const card = app!.querySelector<HTMLElement>(`.player-card[data-player-id="${vote.playerId}"]`);
          if (!card) continue;
          card.classList.add(vote.approved ? "vote-highlight-approve" : "vote-highlight-reject");
        }
      } catch { /* ignore */ }
    });
    listen(bar, "mouseleave", () => {
      app!.querySelectorAll(".vote-highlight-approve, .vote-highlight-reject").forEach((el) => {
        el.classList.remove("vote-highlight-approve", "vote-highlight-reject");
      });
    });
  });

  app!.querySelectorAll<HTMLElement>("[data-quest-detail]").forEach(marker => {
    listen(marker, "click", () => {
      const questIndex = Number(marker.dataset.questDetail);
      const state = serverState.publicState;
      if (!state || !getCompletedQuestDetails(state, questIndex)) return;
      uiState.selectedQuestForDetail = questIndex;
      render();
    });
  });
}

function emitAck(event: string, payload: Record<string, unknown>, callback: (ack: Ack) => void): void {
  if (tavernRooms && (event === "room:create" || event === "room:join")) {
    if (serverState.identity || networkState.pendingActions.has("room:create") || networkState.pendingActions.has("room:join")) return;
    if (!ensureServerConnected()) return;
  }
  if (networkState.pendingActions.has(event)) {
    return;
  }

  networkState.pendingActions.add(event);
  disableActionButtons(event);

  commands.send(event, payload, result => {
    networkState.pendingActions.delete(event);
    enableActionButtons(event);
    networkState.uncertainNotice = false;
    if (result.code === "PROTOCOL_MISMATCH") { window.location.reload(); return; }
    if (result.code === "REQUEST_EXPIRED") syncClock();
    if (result.code === "STALE_PHASE") requestStateSync();
    callback(result);

  });
}

function disableActionButtons(event: string): void {
  const actions = REQUEST_ACTIONS[event] || [];
  actions.forEach(action => {
    app?.querySelectorAll<HTMLButtonElement>(`[data-action="${action}"]`).forEach(btn => {
      btn.disabled = true;
      btn.classList.add("loading");
    });
  });
}

function enableActionButtons(event: string): void {
  const actions = REQUEST_ACTIONS[event] || [];
  actions.forEach(action => {
    app?.querySelectorAll<HTMLButtonElement>(`[data-action="${action}"]`).forEach(btn => {
      btn.disabled = false;
      btn.classList.remove("loading");
      if (action === "mission-fail" && !serverState.privateState?.canFailMission) btn.disabled = true;
      if ((action === "vote-yes" || action === "vote-no") && !serverState.privateState?.canVote) btn.disabled = true;
      if (action === "mission-success" && !serverState.privateState?.canMission) btn.disabled = true;
      if (action === "propose" && (!serverState.privateState?.canPropose || uiState.pendingTeam.size !== getTeamSizeForDisplay(uiState.pendingQuestIndex))) btn.disabled = true;
      if (action === "assassinate" && (!serverState.privateState?.canAssassinate || !uiState.pendingAssassinTarget)) btn.disabled = true;
      if (action === "end-speech" && (serverState.publicState?.phase !== "speech" || serverState.publicState.timer?.speakerId !== serverState.identity?.playerId)) btn.disabled = true;
      if (action === "draw-gun" && !serverState.privateState?.canDraw) btn.disabled = true;
      if ((action === "peek" || action === "bow" || action === "rise" || action === "lower") &&
          !nightActionOpen(viewContext(), serverState.identity?.playerId ?? "", action)) btn.disabled = true;
      if (action === "start" && serverState.publicState) {
        const me = serverState.publicState.players.find(p => p.id === serverState.identity?.playerId);
        btn.disabled = !networkState.serverConnected || !me?.isHost || serverState.publicState.players.length !== serverState.publicState.targetPlayerCount || serverState.publicState.players.some(p => !p.connected || (!p.isHost && !p.ready));
      }
      if (serverState.identity && !networkState.sessionReady) btn.disabled = true;
    });
  });
}

function ensureView(): void {
  if (!serverState.publicState || !serverState.privateState) requestStateSync();
}

function requestStateSync(showErrors = false): void {
  if (!serverState.identity || networkState.syncInFlight || !socket.connected) return;

  networkState.syncInFlight = true;
  const generation = ++networkState.stateSyncGeneration;
  const payload = authPayload();
  let settled = false;
  const timer = window.setTimeout(() => {
    if (settled || generation !== networkState.stateSyncGeneration) return;
    settled = true;
    networkState.syncInFlight = false;
    if (showErrors) showToast("状态同步超时，请检查网络连接。");
    render();
  }, STATE_SYNC_TIMEOUT_MS);

  socket.emit("room:sync", payload, (ack: Ack | undefined) => {
    if (settled || generation !== networkState.stateSyncGeneration) return;
    settled = true;
    window.clearTimeout(timer);
    networkState.syncInFlight = false;

    if (!ack?.ok) {
      const message = ack?.error ?? "状态同步失败，请重试。";
      if (isSessionInvalid(message, ack?.code)) {
        leaveForced(message);
        return;
      }
      if (showErrors) showToast(message);
      else render();
    } else {
      const needsRender = !networkState.sessionReady;
      networkState.sessionReady = true;
      if (needsRender) render();
      commands.resume();
    }
  });
}

function ensureServerConnected(): boolean {
  if (networkState.serverConnected && socket.connected && (!serverState.identity || networkState.sessionReady)) return true;
  showToast("连接已断开，正在重连...");
  requestStateSync(true);
  return false;
}

function isSessionInvalid(message: string, code?: string): boolean {
  if (code === "SESSION_INVALID" || code === "ROOM_NOT_FOUND" || code === "PLAYER_NOT_FOUND") return true;
  const text = message.toLowerCase();
  return message.includes("房间不存在") || message.includes("玩家不存在") || message.includes("会话已失效") || message.includes("请求格式不正确") || text.includes("room does not exist") || text.includes("session expired");
}

function ackToast(ack: Ack): void {
  if (!ack.ok) showToast(formatRoleText(ack.error ?? "Action failed"));
}

function authPayload(): Record<string, string> {
  const identity = serverState.identity;
  if (!identity) throw new Error("Not joined");
  return {
    roomCode: identity.roomCode,
    playerId: identity.playerId,
    sessionToken: identity.sessionToken,
  };
}

function enterTable(next: Identity): void {
  if (!tavernRooms) return showPageTransition(() => setIdentity(next));
  clearToast();
  localStorage.setItem(NICKNAME_KEY, next.name);
  uiState.landingDraft.name = next.name;
  uiState.landingDraft.roomCode = "";
  uiState.showWardrobe = false;
  if (invite) window.history.replaceState(null, "", window.location.pathname);
  setIdentity(next);
}

function setIdentity(next: Identity): void {
  serverState.identity = next;
  networkState.sessionReady = true;
  localStorage.setItem(SESSION_KEY, JSON.stringify(next));
  ensureView();
  render();
}

function readSession(): Identity | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as Identity) : null;
  } catch {
    return null;
  }
}

function clearSession(): void {
  motion.reset();
  commands.cancel();
  networkState.pendingActions.clear();
  networkState.stateSyncGeneration++;
  networkState.syncInFlight = false;
  if (!tavernRooms || readSession()?.playerId === serverState.identity?.playerId) localStorage.removeItem(SESSION_KEY);
  serverState.clear();
  uiState.pendingTeamDraftKey = "";
  uiState.pendingQuestIndex = 0;
}

function reconcilePendingTeam(state: PublicRoomState): void {
  const draftKey = `${state.roomCode}:${state.phaseId}:${state.phase}:${state.questIndex}:${state.leaderId ?? ""}`;
  if (state.phase !== "team" || state.recovery || draftKey !== uiState.pendingTeamDraftKey) {
    uiState.pendingTeam = new Set(state.proposal);
    uiState.pendingQuestIndex = state.questIndex;
    uiState.pendingTeamDraftKey = draftKey;
    return;
  }

  const validPlayerIds = new Set(state.players.filter((player) => state.tableRules || player.connected).map((player) => player.id));
  uiState.pendingTeam = new Set([...uiState.pendingTeam].filter((playerId) => validPlayerIds.has(playerId)).slice(0, getTeamSizeForDisplay(uiState.pendingQuestIndex)));
}

function clearToast(): void {
  document.querySelector(".toast")?.remove();
  if (uiState.toastTimer !== null) {
    window.clearTimeout(uiState.toastTimer);
    uiState.toastTimer = null;
  }
}

function showToast(message: string, type: "info" | "success" | "error" = "info"): void {
  clearToast();
  const icons = { info: "info", success: "check", error: "alert" };
  const titles = { info: "房间提示", success: "操作完成", error: "操作未完成" };
  const toastElement = document.createElement("div");
  toastElement.className = `toast toast-${type}`;
  toastElement.setAttribute("role", "alert");
  toastElement.innerHTML = `
    <span class="toast-icon">${icon(icons[type], 22)}</span>
    <div class="toast-copy"><strong>${titles[type]}</strong><span class="toast-message">${escapeHtml(message)}</span></div>
    <button class="toast-close icon-btn" type="button" title="关闭提示" aria-label="关闭提示">${icon("close")}</button>
  `;

  toastElement.querySelector(".toast-close")?.addEventListener("click", clearToast);
  document.body.appendChild(toastElement);
  uiState.toastTimer = window.setTimeout(clearToast, 6000);
}

function readInput(selector: string): string {
  return app!.querySelector<HTMLInputElement>(selector)?.value.trim() ?? "";
}

function requireInput(selector: string, message: string): string {
  const input = app!.querySelector<HTMLInputElement>(selector);
  const value = input?.value.trim() ?? "";
  if (!value) {
    showToast(message);
    input?.focus();
  }
  return value;
}

function readNumberInput(selector: string, fallback: number): number {
  const value = app!.querySelector<HTMLInputElement | HTMLSelectElement>(selector)?.value;
  const parsed = value ? parseInt(value, 10) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : fallback;
}
function getTeamSizeForDisplay(index: number): number {
  const state = serverState.publicState;
  const count = state ? getTargetPlayerCount(state) : 5;
  return serverState.publicState?.tableRules?.sizes[index] ?? getTeamSize(count, index);
}

function maybeShowGameResult(state: PublicRoomState): void {
  if (state.recovery || state.phase !== "result" || !state.winner) return;

  const resultKey = `${state.roomCode}:${state.winner}:${state.winnerReason}`;
  if (resultKey === uiState.lastGameResultKey) return;

  uiState.lastGameResultKey = resultKey;

  // The revolver's shot plays on the 3D table first; the result card waits for the smoke to clear.
  const hold = world?.resultHoldMs() ?? 0;
  if (hold > 0) {
    const phaseId = state.phaseId;
    window.setTimeout(() => {
      if (serverState.publicState?.phaseId === phaseId && serverState.publicState.phase === "result") showGameResult(serverState.publicState);
    }, hold);
    return;
  }
  showGameResult(state);
}

function showGameResult(state: PublicRoomState): void {
  if (state.phase !== "result" || !state.winner) return;
  document.querySelector(".game-result-overlay")?.remove();
  const overlay = document.createElement("div");
  const isGoodWin = state.winner === "good";
  overlay.className = `game-result-overlay ${isGoodWin ? "good-victory" : "evil-victory"}`;
  overlay.innerHTML = `
    <div class="game-result-card">
      <button class="modal-close" aria-label="关闭对局结果">${icon("close")}</button>
      <div class="game-result-ring"></div>
      <div class="game-result-crown">${icon(isGoodWin ? "crown" : "swords", 40)}</div>
      <div class="game-result-title">${FACTION_NAMES[isGoodWin ? "good" : "evil"]}胜利</div>
      <div class="game-result-subtitle">${escapeHtml(formatSettlement(state))}</div>
    </div>
  `;
  document.body.appendChild(overlay);
  overlay.querySelector(".modal-close")?.addEventListener("click", () => overlay.remove());
  window.setTimeout(() => overlay.classList.add("leaving"), 3500);
  window.setTimeout(() => overlay.remove(), 4200);
}

function getShareLinks(): Array<{ label: string; url: string }> {
  const state = serverState.publicState!;
  const roomParam = `?room=${encodeURIComponent(state.roomCode)}`;
  const currentOrigin = window.location.origin || "http://localhost:3000";
  const currentUrl = `${currentOrigin}${roomParam}`;
  if (privateTable) {
    const urls = [...new Set([currentOrigin, ...state.localUrls.map(url => new URL(url).origin)])];
    const targets = urls.filter(url => {
      const host = new URL(url).hostname;
      return host !== "localhost" && host !== "127.0.0.1" && host !== "[::1]";
    });
    if (tavernRooms && !targets.length) return [{ label: "本机链接", url: currentUrl }];
    return targets.map(url => ({ label: url === currentOrigin ? "当前链接" : "局域网链接", url: tavernRooms ? url + roomParam : url }));
  }
  const localhostUrl = state.localUrls.find((url) => url.includes("localhost")) ?? `http://localhost:3000${roomParam}`;
  const lanUrl = state.localUrls.find((url) => !url.includes("localhost")) ?? currentUrl;

  return [
    { label: "本机链接", url: localhostUrl },
    { label: "当前链接", url: currentUrl },
    { label: "局域网链接", url: lanUrl },
  ];
}
