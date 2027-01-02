import { turnAt, TURN_MS } from "../../shared/dealClock";
import { phaseAge } from "../hand";
import { FACTION_NAMES, getRequiredFails, getTeamSize, lockedEvilWin, type PublicRoomState } from "../../shared/game";
import { mustSit } from "../../shared/floorPlan";
import { direction } from "../bartender";
import { type Flame } from "../../shared/night";
import { icon } from "../icons";
import { seatPortraitMarkup } from "../portraits";
import { formatRoleName } from "../roleLabels";
import { escapeHtml, getTargetPlayerCount, getTimerRemainingMs } from "../viewHelpers";
import type { GameViewContext } from "./context";

import { renderVoteDetails } from "./history";

/** Candle colours carry the meaning: red is evil, blue may be Merlin, gold is a friend. */
export const FLAME_LABEL: Record<Flame, string> = { red: "红", blue: "蓝", gold: "金" };
export const FLAME_MEANING: Record<Flame, string> = { red: "坏人", blue: "可能是梅林", gold: "同伴" };

/** During "peek" the server lists who looked; afterwards only the local flip remembers it. */
export function hasLooked(context: GameViewContext, myId: string): boolean {
  const night = context.publicState?.night;
  if (!night) return false;
  return night.step === "peek" ? night.done.includes(myId) || !!context.peeked : !!context.peeked;
}

export type NightAction = "peek" | "bow" | "rise" | "lower";

/** Whether the host is still waiting for this action from me. */
export function nightActionOpen(context: GameViewContext, myId: string, action: NightAction): boolean {
  const state = context.publicState;
  const night = state?.night;
  if (!night || state.phase !== "reveal" || night.paused) return false;
  const mine = context.privateState?.night ?? null;
  if (action === "peek") return context.privateState?.playerId === myId && !!context.privateState.role && night.step === "peek" && !hasLooked(context, myId);
  if (action === "bow") return night.step === "bow" && !night.done.includes(myId);
  if (!mine) return false;
  if (action === "rise") return mine.called && !mine.waiting && !mine.raised && !night.looking && !context.raised;
  return mine.raised;
}

export function renderFlameList(state: PublicRoomState, lit: readonly string[], flame: Flame | null): string {
  if (!lit.length) return "";
  const label = flame ? `${FLAME_LABEL[flame]}烛 · ${FLAME_MEANING[flame]}` : "烛火";
  const names = lit.map(id => {
    const name = state.players.find(player => player.id === id)?.name ?? "离场玩家";
    return `<span class="flame-name">${escapeHtml(name)}</span>`;
  }).join("、");
  return `<dl class="flame-list" aria-label="烛火所示">
    <dt class="flame-label${flame ? ` flame-${flame}` : ""}"><span class="flame-dot" aria-hidden="true"></span>${label}</dt>
    <dd>${names}</dd>
  </dl>`;
}

export function renderMissionOutcome(state: PublicRoomState): string {
  const entry = [...state.history].reverse().find(h => h.type === "mission");
  if (!entry) return "";
  const successful = entry.result === "success";
  const fails = entry.fails ?? 0;
  const successes = entry.team.length - fails;
  const cards = entry.cards ?? Array.from({length:entry.team.length}, (_,i) => i<successes ? "success" : "fail");
  const age = phaseAge(state);
  const teamNames = entry.team.map(id => escapeHtml(state.players.find(p => p.id === id)?.name ?? "")).join("、");
  return `<section class="round-table mission-outcome ${successful ? "outcome-success" : "outcome-fail"}" data-render-key="mission:${state.phaseId}" aria-label="任务结果">
    <div class="outcome-emblem">${icon(successful ? "shield" : "swords", 64)}</div>
    <p class="outcome-kicker">任务 ${entry.quest} · ${entry.team.length} 人执行</p>
    <h2>${successful ? "任务成功" : "任务失败"}</h2>
    <div class="outcome-cards" aria-label="任务牌汇总">${cards.map((face,i) => {
      const delay = entry.cards ? turnAt(cards.length,i) - age : 0;
      return `<div class="outcome-card ${face}" style="--card-order:${i};--flip:${delay}ms;--turn:${TURN_MS}ms">${icon(face === "success" ? "check" : "close", 28)}<span>${face === "success" ? "成功" : "失败"}</span></div>`;
    }).join("")}</div>
    <p class="outcome-tally">${successes} 张成功牌 <span>·</span> ${fails} 张失败牌</p>
    <p class="outcome-team">${teamNames}</p>
    <div class="outcome-score"><span>成功 <strong>${state.score.success}</strong></span><span>失败 <strong>${state.score.fail}</strong></span></div>
    <div class="identity-progress outcome-progress"><div data-phase-progress style="width:100%"></div></div>
  </section>`;
}

export function renderProposalOutcome(state: PublicRoomState): string {
  const entry = state.history.at(-1);
  if (entry?.type !== "vote" || !entry.rejections) return "";
  const elapsed = state.timer ? Math.max(0, state.timer.durationMs - getTimerRemainingMs(state.timer.deadline)) : 0;
  return `<section class="round-table proposal-outcome" data-render-key="proposal:${state.phaseId}" aria-label="发车结果" style="--result-offset:-${elapsed}ms">
    <div class="proposal-seal">${icon("shieldX", 58)}</div>
    <p class="outcome-kicker">任务 ${entry.quest} · 第 ${state.rejectCount} / ${state.tableRules?.attempts ?? state.players.length} 次提案</p>
    <h2>发车失败</h2>
    <p class="proposal-caption">队伍提案被否决</p>
    <div class="proposal-team-list" aria-label="本次提议队员">${entry.team.map((id, index) => {
      const player = state.players.find(candidate => candidate.id === id);
      return `<div class="proposal-team-member" style="--member-order:${index}" title="${escapeHtml(player?.name ?? "玩家")}"><span class="proposal-avatar">${seatPortraitMarkup(player?.position ?? index, "avatar-art", player?.avatar)}</span><span>${escapeHtml(player?.name ?? "玩家")}</span></div>`;
    }).join("")}</div>
    <div class="proposal-vote-counts"><span>${icon("check", 16)}赞成 <strong>${entry.approvals ?? 0}</strong></span><span>${icon("close", 16)}反对 <strong>${entry.rejections}</strong></span></div>
    ${renderVoteDetails(entry, state)}
    <div class="identity-progress outcome-progress"><div data-phase-progress style="width:100%"></div></div>
  </section>`;
}

export type SeatVoteToken = "sealed" | "approve" | "reject";

/** A lamp is neutral until every vote is in. Secret ballots never show individual colours. */
export function seatVoteToken(state: PublicRoomState, playerId: string): SeatVoteToken | null {
  if (state.phase === "vote") return state.voteSubmitted.includes(playerId) ? "sealed" : null;
  const latest = state.history.at(-1);
  if (!["mission","proposalResult"].includes(state.phase) || latest?.type !== "vote" || latest.forced || state.house?.includes("secretBallot")) return null;
  const vote = latest.voteDetails?.find(detail => detail.playerId === playerId);
  return vote ? vote.approved ? "approve" : "reject" : null;
}

/** Mission cards laid face-down in the middle of the table as team members act. */
export function missionCardSlots(state: PublicRoomState): { placed: number; total: number } | null {
  if (state.phase !== "mission" || !state.proposal.length) return null;
  return { placed: Math.min(state.missionSubmitted.length, state.proposal.length), total: state.proposal.length };
}

function renderVoteToken(token: SeatVoteToken | null, playerId: string): string {
  if (!token) return "";
  const label = token === "sealed" ? "已投票" : token === "approve" ? "赞成" : "反对";
  const glyph = token === "sealed" ? "" : icon(token === "approve" ? "check" : "close", 13);
  return `<span class="vote-token ${token}" data-render-key="token:${playerId}:${token === "sealed" ? "sealed" : "open"}" role="img" aria-label="${label}">${glyph}</span>`;
}

function renderMissionCards(state: PublicRoomState): string {
  const slots = missionCardSlots(state);
  if (!slots) return "";
  return `<div class="table-cards" role="img" aria-label="已扣下 ${slots.placed} / ${slots.total} 张任务牌">${Array.from({ length: slots.total }, (_, index) => {
    const placed = index < slots.placed;
    return `<span class="table-card ${placed ? "placed" : ""}" data-render-key="table-card:${index}:${placed ? "placed" : "open"}"></span>`;
  }).join("")}</div>`;
}

export function renderRoundTable(context: GameViewContext, myId: string, timer = ""): string {
  const { publicState, privateState, pendingTeam, pendingQuestIndex, pendingAssassinTarget } = context;
  const state = publicState!;
  const outcome = state.recovery ? "" : state.phase === "missionResult" ? renderMissionOutcome(state)
    : state.phase === "proposalResult" ? renderProposalOutcome(state) : "";
  if (outcome && context.flat) return outcome;
  const drafting = state.phase === "team";
  const interactive = (drafting && state.leaderId === myId && !!privateState?.canPropose) || (state.phase === "assassin" && !!privateState?.canAssassinate);
  const ordered = state.players;
  const count = state.phase === "lobby" ? Math.max(ordered.length, state.targetPlayerCount) : ordered.length;
  const lobbyReady = state.players.length === state.targetPlayerCount && state.players.every(p => p.connected && (p.isHost || p.ready));
  const victoryStrike = state.phase === "assassin" && lockedEvilWin(state);
  // Without the 3D candles the flat seats carry my own night sights, and nobody else's.
  const sight = context.flat && state.phase === "reveal" ? privateState?.night : null;
  const litIds = new Set(sight?.lit ?? []);
  const litFlame = litIds.size ? sight?.flame ?? null : null;
  const phases = { lobby: lobbyReady ? "全员就绪" : state.players.length === state.targetPlayerCount ? "等待准备" : "等待入席", reveal: direction(state)?.line ?? (state.night?.paused ? "等待重连" : "身份"), team: "队长组队", vote: "队伍表决", proposalResult: "发车结果", mission: "执行任务", missionResult: "任务结果", speech: "轮流发言", assassin: victoryStrike ? "胜后刺杀" : "刺杀阶段", result: "对局结束" };
  const latestEntry = state.history.at(-1);
  const tableDetail = victoryStrike ? "藏锋者已胜" : state.phase === "lobby" ? `${state.players.length} / ${state.targetPlayerCount} 人` :
    state.phase === "speech" ? latestEntry?.type === "mission" ? `任务 ${latestEntry.quest} 已完成` : "队伍提案被否决" :
    state.phase === "result" ? `${FACTION_NAMES[state.winner ?? "evil"]}获胜` :
    `任务 ${drafting ? pendingQuestIndex + 1 : state.questIndex + 1}`;
  const playerSeats = Array.from({ length: count }, (_, index) => {
    const player = ordered[index];
    // Every screen sees the same seats, so a walk across the table stays meaningful on a phone.
    const angle = (2 * Math.PI * index) / count;
    const x = 50 + 39 * Math.sin(angle);
    const y = 50 - 36 * Math.cos(angle);
    const position = `style="left:${x.toFixed(2)}%;top:${y.toFixed(2)}%;--delay:-${index * 0.71}s"`;
    const chair = `<span class="inn-chair" aria-hidden="true"><b>${index + 1}</b></span>`;
    if (!player) return `<div class="inn-seat vacant" ${position} aria-label="空座位 ${index + 1}">${chair}</div>`;
    const isLeader = player.id === state.leaderId;
    const isSpeaking = state.phase === "speech" && state.timer?.speakerId === player.id;
    const isSelected = state.phase === "assassin" ? pendingAssassinTarget === player.id : drafting ? pendingTeam.has(player.id) : state.proposal.includes(player.id);
    const isReady = state.phase === "lobby" && player.ready;
    const revealed = state.revealedRoles.find((r) => r.playerId === player.id);
    const canSelect = interactive && (state.phase !== "assassin" || player.id !== myId && !revealed);
    const seatFlame = litFlame && litIds.has(player.id) ? litFlame : null;
    const sideClass = revealed ? (revealed.side === "good" ? "side-good" : "side-evil") : "";
    const status = !player.connected ? "离线" : revealed ? formatRoleName(revealed.roleName) : (isSpeaking ? "发言中" :
      state.phase === "lobby" ? (player.isHost ? "房主" : isReady ? "已准备" : "未准备") :
      state.phase === "mission" && state.missionSubmitted.includes(player.id) ? "已行动" :
      state.phase === "vote" && state.voteSubmitted.includes(player.id) ? "已投票" : isSelected ? (state.phase === "assassin" ? "刺杀目标" : "任务队员") : isLeader ? "队长" : "在场");
    return `
      <div class="inn-seat${seatFlame ? ` flame-${seatFlame}` : ""}" ${position} data-render-key="seat:${player.id}" data-player-id="${player.id}">
        <div class="player-card ${sideClass} ${player.id === myId ? "is-self" : ""} ${isLeader ? "leader" : ""} ${isSpeaking ? "speaking" : ""} ${isSelected ? "selected" : ""} ${isReady ? "ready" : ""} ${!player.connected ? "offline" : ""}"
             data-player-id="${player.id}" ${canSelect ? `role="button" tabindex="0" aria-pressed="${isSelected}"` : ""} title="${escapeHtml(player.name)} · ${escapeHtml(status)}">
          ${chair}
          <span class="inn-body" data-body="${player.id}">
            <span class="inn-actor" data-actor="${player.id}">
              ${seatPortraitMarkup(player.position, "", player.avatar)}
              <span class="inn-fx"></span>
            </span>
          </span>
          ${isSelected && state.phase === "assassin" ? `<span class="seat-reticle">${icon("crosshair", 64)}</span>` : isSelected ? `<span class="seat-selected">${icon("check", 16)}</span>` : ""}
          ${isSpeaking ? `<span class="seat-speaking">${icon("mic", 12)}</span>` : ""}
          <div class="inn-tag">
            <div class="inn-line">${isLeader || (player.isHost && state.phase === "lobby") ? icon("crown", 14) : ""}${player.id === myId ? '<span class="seat-self">你</span>' : ""}${player.isAI ? '<small class="inn-npc">NPC</small>' : ""}<div class="player-name">${escapeHtml(player.name)}</div></div>
            <div class="player-status">${status === "在场" || status === "队长" ? "" : escapeHtml(status)}</div>
          </div>
        </div>
        ${seatFlame ? `<span class="seat-flame flame-${seatFlame}" data-render-key="flame:${player.id}:${seatFlame}" role="img" aria-label="${FLAME_LABEL[seatFlame]}烛 · ${FLAME_MEANING[seatFlame]}"></span>` : ""}
        ${renderVoteToken(seatVoteToken(state, player.id), player.id)}
      </div>
    `;
  }).join("");

  const serving = !state.recovery && !mustSit(state.phase) && state.phase !== "result" ? `
    <div class="inn-serve">
      <button type="button" data-put hidden>放下</button>
      <button type="button" data-leave-counter>离开吧台</button>
    </div>` : "";
  const sideControls = state.phase !== "lobby" && (serving || state.phase === "assassin");
  return `
    <div class="inn-stage" data-player-count="${count}" data-render-key="round-table" aria-label="圆桌座位">
      ${sideControls ? "" : serving}
      <div class="inn-camera" aria-label="座位操作">
        <button type="button" data-camera="reset" title="恢复座位视角（R）">${icon("orbit",16)}复位</button>
        <button type="button" data-neck="menu" aria-expanded="false" hidden>${icon("dice",16)}动作</button>
      </div>
      <div class="look-lock" aria-hidden="true"><i></i><span>自由环视 <kbd>Esc</kbd> 释放鼠标</span></div>
      <div class="head-pad" hidden aria-label="座位动作" role="group">
        <button type="button" data-neck="toggle" aria-pressed="true">移动脖子<span aria-hidden="true">开</span></button>
        <button data-neck="KeyW">伸头 <kbd>W</kbd></button><button data-neck="KeyS">缩短 <kbd>S</kbd></button>
        <button data-neck="KeyR">收回 <kbd>R</kbd></button>
        <button data-neck="Digit1">举手 <kbd>1</kbd></button><button data-neck="Digit2">摇头 <kbd>2</kbd></button>
        <button data-neck="Digit3">点头 <kbd>3</kbd></button>
        <button data-neck="Digit4">挑衅 <kbd>4</kbd></button><button data-neck="ArrowUp">上移 ↑</button>
        <button data-neck="KeyO">张嘴 <kbd>O</kbd></button>
        <button data-neck="ArrowLeft">左移 ←</button><button data-neck="ArrowDown">下移 ↓</button>
        <button data-neck="ArrowRight">右移 →</button>
        <button data-neck="KeyV">锁定鼠标 V · Esc 退出</button>
      </div>
      <div class="inn-felt"></div>
      <div class="inn-center">
        <div class="table-phase" role="status">${state.recovery ? "等待重连" : phases[state.phase]}</div>
        ${state.night ? "" : timer}
        <div class="inn-detail">${tableDetail}${drafting ? ` · 已选 ${pendingTeam.size}/${(state.tableRules?.sizes[pendingQuestIndex]??getTeamSize(getTargetPlayerCount(state), pendingQuestIndex))} 人` : ""}</div>
        ${renderMissionCards(state)}
      </div>
      ${playerSeats}
      ${latestEntry?.type === "vote" && !latestEntry.forced && (state.phase === "mission" || state.phase === "proposalResult")
        ? `<div class="lamp-tally"><span>${icon("check",18)} ${latestEntry.approvals ?? 0}</span><span>${icon("close",18)} ${latestEntry.rejections ?? 0}</span></div>` : ""}
      ${outcome}
      <div class="inn-roam" aria-hidden="true" data-render-key="inn-roam"></div>
    </div>
    ${sideControls ? `<div class="inn-interact" data-render-key="interact">${serving}</div>` : ""}
  `;
}

export function renderQuestTrack(context: GameViewContext): string {
  const { publicState, identity, pendingQuestIndex } = context;
  const getTeamSizeForDisplay = (index: number) => publicState?.tableRules?.sizes[index] ?? getTeamSize(getTargetPlayerCount(publicState), index);

  const state = publicState!;
  const isLeaderDrafting = state.phase === "team" && state.leaderId === identity?.playerId;
  const highlightedQuestIndex = state.phase === "team" ? pendingQuestIndex : state.questIndex;

  const markers = Array.from({ length: 5 }, (_, i) => {
    const history = state.history.find((h) => h.type === "mission" && h.quest === i + 1);
    const teamSize = getTeamSizeForDisplay(i);
    const isCurrent = state.phase !== "lobby" && highlightedQuestIndex === i && !history;
    const status = history ? history.result === "success" ? "成功" : "失败" : isCurrent ? state.phase === "mission" ? "执行中" : state.phase === "vote" ? "表决中" : state.phase === "proposalResult" ? "待重选" : "待发车" : "待选";
    const selectable = isLeaderDrafting && context.privateState?.canPropose && !history && !state.recovery && (state.tableRules?.anyQuest!==false || i===state.questIndex);
    const tag = history || selectable ? "button" : "div";
    const needed=state.tableRules?.fails[i]??getRequiredFails(getTargetPlayerCount(state),i);const rule = needed>1?`，${needed} 张失败牌才失败`:"";
    const statusIcon = history ? history.result === "success" ? "check" : "close" : "flag";

    return `
      <${tag} class="quest-marker ${history ? history.result : isCurrent ? "current" : "pending"}" aria-label="任务${i + 1}，${teamSize}人，${status}${rule}${history ? "，查看详情" : ""}" ${isCurrent ? 'aria-current="step"' : ""} ${history ? `type="button" data-quest-detail="${i}" aria-haspopup="dialog"` : selectable ? `type="button" data-quest-index="${i}" aria-pressed="${isCurrent}"` : ""}>
        <span class="quest-index">任务 ${i + 1}</span>
        <div class="quest-status">${icon(statusIcon, 20)}</div>
        <strong class="quest-state">${status}</strong>
        <span class="quest-team">${icon("user", 11)}${teamSize} 人${rule ? `<em title="${needed} 张失败牌才失败">·${needed}败</em>` : ""}</span>
      </${tag}>
    `;
  }).join("");

  return `
    <div class="quest-track" data-render-key="quests">
      ${markers}
    </div>
  `;
}
