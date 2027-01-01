import { FACTION_NAMES, getRequiredFails, getTeamSize, lockedEvilWin, type PublicRoomState } from "../../shared/game";
import { icon } from "../icons";
import { seatPortraitMarkup } from "../portraits";
import { formatRoleName } from "../roleLabels";
import { escapeHtml, getTargetPlayerCount, getTimerRemainingMs } from "../viewHelpers";
import type { GameViewContext } from "./context";

import { renderVoteDetails } from "./history";

export function renderMissionOutcome(state: PublicRoomState): string {
  const entry = [...state.history].reverse().find(h => h.type === "mission");
  if (!entry) return "";
  const successful = entry.result === "success";
  const fails = entry.fails ?? 0;
  const successes = entry.team.length - fails;
  const teamNames = entry.team.map(id => escapeHtml(state.players.find(p => p.id === id)?.name ?? "")).join("、");
  return `<section class="round-table mission-outcome ${successful ? "outcome-success" : "outcome-fail"}" data-render-key="mission:${state.phaseId}" aria-label="任务结果">
    <div class="outcome-emblem">${icon(successful ? "shield" : "swords", 64)}</div>
    <p class="outcome-kicker">任务 ${entry.quest} · ${entry.team.length} 人执行</p>
    <h2>${successful ? "任务成功" : "任务失败"}</h2>
    <div class="outcome-cards" aria-label="任务牌汇总">${Array.from({ length: entry.team.length }, (_, i) => `<div class="outcome-card ${i < successes ? "success" : "fail"}" style="--card-order:${i}">${icon(i < successes ? "check" : "close", 28)}<span>${i < successes ? "成功" : "失败"}</span></div>`).join("")}</div>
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

/** Face-down while the table votes; turned over during the mission that the vote approved. */
export function seatVoteToken(state: PublicRoomState, playerId: string): SeatVoteToken | null {
  if (state.phase === "vote") return state.voteSubmitted.includes(playerId) ? "sealed" : null;
  const latest = state.history.at(-1);
  if (state.phase !== "mission" || latest?.type !== "vote" || latest.forced) return null;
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
  if (!state.recovery && state.phase === "missionResult") return renderMissionOutcome(state);
  if (!state.recovery && state.phase === "proposalResult") return renderProposalOutcome(state);
  const usesLocalTeamDraft = state.phase === "team" && state.leaderId === myId;
  const interactive = (usesLocalTeamDraft && !!privateState?.canPropose) || (state.phase === "assassin" && !!privateState?.canAssassinate);
  const ordered = state.players;
  const count = state.phase === "lobby" ? Math.max(ordered.length, state.targetPlayerCount) : ordered.length;
  const lobbyReady = state.players.length === state.targetPlayerCount && state.players.every(p => p.connected && (p.isHost || p.ready));
  const victoryStrike = state.phase === "assassin" && lockedEvilWin(state);
  const phases = { lobby: lobbyReady ? "全员就绪" : "等待入席", reveal: "身份揭晓", team: "队长组队", vote: "队伍表决", proposalResult: "发车结果", mission: "执行任务", missionResult: "任务结果", speech: "轮流发言", assassin: victoryStrike ? "胜后刺杀" : "刺杀阶段", result: "对局结束" };
  const latestEntry = state.history.at(-1);
  const tableDetail = victoryStrike ? "藏锋者已胜" : state.phase === "lobby" ? `${state.players.length} / ${state.targetPlayerCount} 人` :
    state.phase === "speech" ? latestEntry?.type === "mission" ? `任务 ${latestEntry.quest} 已完成` : "队伍提案被否决" :
    state.phase === "result" ? `${FACTION_NAMES[state.winner ?? "evil"]}获胜` :
    `任务 ${usesLocalTeamDraft ? pendingQuestIndex + 1 : state.questIndex + 1}`;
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
    const isSelected = state.phase === "assassin" ? pendingAssassinTarget === player.id : usesLocalTeamDraft ? pendingTeam.has(player.id) : state.proposal.includes(player.id);
    const isReady = state.phase === "lobby" && player.ready;
    const revealed = state.revealedRoles.find((r) => r.playerId === player.id);
    const canSelect = interactive && (state.phase !== "assassin" || player.id !== myId && !revealed);
    const sideClass = revealed ? (revealed.side === "good" ? "side-good" : "side-evil") : "";
    const status = !player.connected ? "离线" : revealed ? formatRoleName(revealed.roleName) : (isSpeaking ? "发言中" :
      state.phase === "lobby" ? (player.isHost ? "房主" : isReady ? "已准备" : "未准备") :
      state.phase === "mission" && state.missionSubmitted.includes(player.id) ? "已行动" :
      state.phase === "vote" && state.voteSubmitted.includes(player.id) ? "已投票" : isSelected ? (state.phase === "assassin" ? "刺杀目标" : "任务队员") : isLeader ? "队长" : "在场");
    return `
      <div class="inn-seat" ${position} data-render-key="seat:${player.id}" data-player-id="${player.id}">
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
            <div class="inn-line">${isLeader || (player.isHost && state.phase === "lobby") ? icon("crown", 14) : ""}${player.id === myId ? '<span class="seat-self">你</span>' : ""}<div class="player-name">${escapeHtml(player.name)}</div></div>
            <div class="player-status">${escapeHtml(status)}</div>
          </div>
        </div>
        ${renderVoteToken(seatVoteToken(state, player.id), player.id)}
      </div>
    `;
  }).join("");

  return `
    <div class="inn-stage" data-player-count="${count}" data-render-key="round-table" aria-label="圆桌座位">
      <div class="inn-camera" aria-label="调整视角">
        <button data-camera="minus" aria-label="拉远" title="拉远">${icon("minus",17)}</button>
        <button data-camera="reset" title="恢复全桌视角">${icon("orbit",17)}全桌</button>
        <button data-camera="plus" aria-label="拉近" title="拉近">${icon("plus",17)}</button>
      </div>
      ${state.phase==="lobby"?'<span class="inn-hint">拖动环视 · 点地面走动 · 离座玩跑酷</span>':""}
      <div class="inn-course" data-render-key="parkour-status" role="status" aria-live="polite">
        <strong>跳台挑战</strong><span></span><b>1</b><b>2</b><b>3</b>
      </div>
      <div class="inn-felt"></div>
      <div class="inn-center">
        <div class="table-phase">${state.recovery ? "等待重连" : phases[state.phase]}</div>
        ${timer}
        <div class="inn-detail">${tableDetail}${usesLocalTeamDraft ? ` · 已选 ${pendingTeam.size}/${(state.tableRules?.sizes[pendingQuestIndex]??getTeamSize(getTargetPlayerCount(state), pendingQuestIndex))} 人` : ""}</div>
        ${renderMissionCards(state)}
      </div>
      ${playerSeats}
      <div class="inn-roam" aria-hidden="true" data-render-key="inn-roam"></div>
    </div>
  `;
}

export function renderQuestTrack(context: GameViewContext): string {
  const { publicState, identity, pendingQuestIndex } = context;
  const getTeamSizeForDisplay = (index: number) => publicState?.tableRules?.sizes[index] ?? getTeamSize(getTargetPlayerCount(publicState), index);

  const state = publicState!;
  const isLeaderDrafting = state.phase === "team" && state.leaderId === identity?.playerId;
  const highlightedQuestIndex = isLeaderDrafting ? pendingQuestIndex : state.questIndex;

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
