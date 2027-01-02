import { reversedHand } from "../hand";
import { force } from "../../shared/tableProfile";
import { type PublicRoomState, FACTION_NAMES, getTeamSize, isForcedLaunch, lockedEvilWin } from "../../shared/game";
import { icon } from "../icons";
import { portraitMarkup, rolePortraitCell, seatPortraitMarkup } from "../portraits";
import { formatRoleName, formatRoleText, formatSettlement } from "../roleLabels";
import { escapeHtml, getCompletedQuestIndexes, getTargetPlayerCount } from "../viewHelpers";
import type { GameViewContext } from "./context";
import { nightActionOpen, renderFlameList, type NightAction } from "./table";
import { recordMarkup } from "./history";

export function renderDisclosedRoles(state: PublicRoomState): string {
  const timing = state.tableRules ? "等待刺客确认" : "2 分钟";
  return `<section class="assassin-disclosure" aria-label="藏锋者已亮明身份"><h2>藏锋者 · ${state.revealedRoles.filter(r => r.side === "evil").length} 人</h2><p class="assassin-discussion-label">讨论与刺杀 · ${timing}</p><ul>${state.revealedRoles.filter(role => role.side === "evil").map(role => {
      const player = state.players.find(candidate => candidate.id === role.playerId);
      return `<li data-disclosed-player="${role.playerId}">${portraitMarkup(rolePortraitCell(role.role), "disclosed-art")}<div><strong>${escapeHtml(player?.name ?? "离场玩家")}</strong><span>${formatRoleName(role.roleName)}</span></div></li>`;
    }).join("")}</ul></section>`;
}

/** Only an actionable gesture or a private sight belongs beside the shared clock. */
function renderNightPanel(context: GameViewContext, myId: string): string {
  const { publicState: state, privateState } = context;
  const night = state.night!;
  const mine = privateState?.night;
  const button = (action: NightAction, text: string) => nightActionOpen(context, myId, action)
    ? `<button class="btn btn-primary" data-action="${action}">${text}</button>` : "";

  let content = "";
  if (night.paused) {
    content = '<span class="night-status">等待重连</span>';
  } else if (night.step === "peek" || night.step === "bow") {
    if (night.step === "peek" && context.reading) {
      const role = privateState?.role;
      const face = context.flat && role && privateState.roleName
        ? `<div class="dm-face">${portraitMarkup(rolePortraitCell(role,privateState.servantVariant),"role-art")}你是${escapeHtml(formatRoleName(privateState.roleName))}</div>` : "";
      content = face + '<button class="btn btn-primary" data-action="finish-peek">看完了</button>';
    } else {
      content = night.step === "peek" ? button("peek", "看牌") : button("bow", "闭眼");
    }
  } else if (night.step === "dawn") {
    if (night.restless) content = `<span class="night-status">${night.restless} 人提前抬头</span>`;
  } else if (mine?.raised) {
    content = renderFlameList(state, mine.lit, mine.flame) + button("lower", "看完，闭眼");
  } else {
    content = mine?.waiting || context.raised && !night.looking
      ? '<span class="night-status">等同伴睁眼</span>'
      : button("rise", "抬头睁眼");
  }
  return content ? `<section class="night-ritual" aria-label="入夜" aria-live="polite">${content}</section>` : "";
}

export function renderActionPanel(context: GameViewContext, myId: string): string {
  // The draw confirmation carries the consequences of an early shot.
  const draw = context.privateState?.canDraw && !context.publicState.recovery
    ? `<button class="btn btn-danger" data-action="draw-gun">${icon("target")} 拔枪</button>` : "";
  return draw + renderPhasePanel(context, myId);
}

function renderPhasePanel(context: GameViewContext, myId: string): string {
  const { publicState, privateState, pendingTeam, pendingQuestIndex, pendingAssassinTarget, pendingActions, serverConnected } = context;
  const getTeamSizeForDisplay = (index: number) => publicState?.tableRules?.sizes[index] ?? getTeamSize(getTargetPlayerCount(publicState), index);

  const state = publicState!;
  if (state.recovery) return `<p class="stage-wait" role="status">已重连 ${state.recovery.connected} / ${state.recovery.expected}</p>`;
  const priv = privateState;
  const me = state.players.find((p) => p.id === myId)!;
  if (state.phase === "reveal") return state.night ? renderNightPanel(context, myId) : "";
  if (state.phase === "proposalResult" || state.phase === "missionResult") {
    const locked = lockedEvilWin(state);
    const hasAssassin = !state.tableRules || state.tableRules.roles.includes("assassin");
    let label = "下一位队长组队";
    if ((locked || state.score.success >= 3) && !hasAssassin) label = "对局结算";
    else if (locked) label = "藏锋者已胜 · 胜后刺杀";
    else if (state.score.success >= 3) label = "藏锋者密议";
    else if (state.phase === "missionResult" && !state.tableRules) label = "轮流发言";
    return `<p class="stage-wait" role="status">${label}</p>`;
  }

  if (state.phase === "lobby") {
    const targetPlayerCount = getTargetPlayerCount(state);
    const readyTargetCount = Math.max(targetPlayerCount - 1, 0);
    const readyCount = state.players.filter((player) => !player.isHost && Boolean(player.ready)).length;
    const connectedCount = state.players.filter((player) => Boolean(player.connected)).length;
    const hasTargetPlayers = state.players.length === targetPlayerCount;
    const allConnected = connectedCount === state.players.length;
    const allReady = readyCount === readyTargetCount;
    const isLobbyBusy = !serverConnected;
    const canStart = me.isHost && hasTargetPlayers && allConnected && allReady && !isLobbyBusy;
    const startHint = !hasTargetPlayers
      ? `还差 ${Math.max(targetPlayerCount - state.players.length, 0)} 人`
      : !allConnected
        ? `${state.players.length - connectedCount} 人离线`
        : allReady
          ? ""
          : `${readyTargetCount - readyCount} 人未准备`;
    return `<div class="inn-lobby">
      ${me.isHost ? `<label class="inn-count">
        <span>${icon("users",18)}本局人数</span>
        <select id="lobbyPlayerCount" aria-label="本局人数" ${isLobbyBusy ? "disabled" : ""}>
          ${[5,6,7,8,9,10].map(count => `<option value="${count}" ${count === targetPlayerCount ? "selected" : ""} ${count < state.players.length ? "disabled" : ""}>${count} 人</option>`).join("")}
        </select></label>
        <div class="inn-begin"><button class="btn btn-primary" data-action="start" ${canStart ? "" : "disabled"}>开始游戏</button>
          ${startHint ? `<small>${escapeHtml(startHint)}</small>` : ""}</div>` :
        `<p>已准备 ${readyCount} / ${readyTargetCount}</p>
         <button class="btn ${me.ready ? "btn-secondary" : "btn-primary"}" data-action="ready" ${isLobbyBusy ? "disabled" : ""}>${me.ready ? "取消准备" : "准备"}</button>`}
    </div>`;
  }

  if (state.phase === "team") {
    const forced = state.tableRules ? force(state.tableRules, state.rejectCount) : isForcedLaunch(state.rejectCount, state.players.length);
    if (priv?.canPropose && state.leaderId === myId) {
      const completedQuests = getCompletedQuestIndexes(state);
      const selectedQuest = completedQuests.has(pendingQuestIndex) ? state.questIndex : pendingQuestIndex;
      const selectedTeamSize = getTeamSizeForDisplay(selectedQuest);
      return `
        <div class="action-panel">
          <div class="action-content">
            <p class="launch-status">${forced ? "强制发车 · 免表决" : `提案 ${state.rejectCount + 1} / ${state.tableRules?.attempts ?? state.players.length}`}</p>
            <div class="team-candidates" role="group" aria-label="可选队员">${state.players.map(player => {
              const selected = pendingTeam.has(player.id);
              const disabled = (!state.tableRules && !player.connected) || (!selected && pendingTeam.size >= selectedTeamSize) || pendingActions.has("team:propose");
              return `<button class="team-candidate ${selected ? "selected" : ""}" data-team-player="${player.id}" aria-label="选择 ${escapeHtml(player.name)}" aria-pressed="${selected}" title="${escapeHtml(player.name)}${!player.connected ? " · 离线" : ""}" ${disabled ? "disabled" : ""}>
                <span class="candidate-avatar">${seatPortraitMarkup(player.position, "avatar-art", player.avatar)}</span><span class="candidate-name">${escapeHtml(player.name)}</span><span class="candidate-check" aria-hidden="true">${selected ? icon("check", 14) : ""}</span>
              </button>`;
            }).join("")}</div>
            <div class="draft-summary">
              <span>已选 ${pendingTeam.size} / ${selectedTeamSize} 人</span>
              <span class="selected-names">${[...pendingTeam].map(id => escapeHtml(state.players.find(p => p.id === id)?.name ?? "")).join("、")}</span>
            </div>
            <button class="btn btn-primary" data-action="propose" ${pendingTeam.size === selectedTeamSize ? "" : "disabled"}>
              ${forced ? "确认发车" : "提交队伍"}
            </button>
          </div>
        </div>
      `;
    }
    return forced ? '<p class="stage-wait" role="status">强制发车 · 免表决</p>' : "";
  }

  if (state.phase === "vote" || state.phase === "mission") {
    const voting = state.phase === "vote";
    const submitted = voting ? state.voteSubmitted.length : state.missionSubmitted.length;
    const success = '<button class="btn btn-approve ballot-face" data-action="mission-success">' + icon("check") + '<span>成功</span></button>';
    const failure = `<button class="btn btn-reject ballot-face" data-action="mission-fail"${priv?.canFailMission ? "" : " disabled"}>${icon("close")}<span>失败</span></button>`;
    const total = voting ? state.players.length : state.proposal.length;
    const progress = total > 0 ? (submitted / total) * 100 : 0;
    const autoYes = voting && state.leaderId === myId && state.tableRules?.leaderYes !== false;
    const canAct = voting ? !autoYes && priv?.canVote : priv?.canMission;
    const team = voting ? state.proposal.map(id => escapeHtml(state.players.find(p => p.id === id)?.name ?? "?")).join("、") : "";
    return `
      <div class="action-panel">
        <div class="action-content">
          ${team ? `<div class="vote-team" role="group" aria-label="提议队伍">${team}</div>` : ""}
          <div class="vote-progress-container">
            <div class="vote-progress-bar">
              <div class="vote-progress-fill${voting ? "" : " mission-progress"}" style="width: ${progress}%"></div>
            </div>
            <div class="vote-progress-text">${autoYes ? "自动赞成 · " : ""}${submitted} / ${total} ${voting ? "已投票" : "已提交"}</div>
          </div>
          ${!canAct ? "" : voting ? `
            <div class="vote-buttons">
              <button class="btn vote-lamp green" data-action="vote-yes"><i>${icon("check",20)}</i>赞成</button>
              <button class="btn vote-lamp red" data-action="vote-no"><i>${icon("close",20)}</i>反对</button>
            </div>` :
            `<div class="mission-buttons">${reversedHand(state.phaseId,myId) ? failure+success : success+failure}</div>`}
        </div>
      </div>
    `;
  }

  if (state.phase === "speech") {
    const speaker = state.timer?.speakerId ? state.players.find((player) => player.id === state.timer?.speakerId) : null;
    const isMyTurn = speaker?.id === myId;
    const order = state.speechOrder ?? [];
    const currentIndex = order.indexOf(speaker?.id ?? "");
    const leaderName = state.players.find(player => player.id === state.leaderId)?.name ?? "玩家";
    return `
      <div class="action-panel">
        <div class="action-content">
          <p class="current-speaker">
            ${isMyTurn ? "轮到你" : `${escapeHtml(speaker?.name ?? "玩家")} 发言`}
          </p>
          <div class="speech-summary"><span>下一位队长 <strong>${escapeHtml(leaderName)}</strong></span><span>${currentIndex < 0 ? 0 : currentIndex + 1} / ${order.length}</span></div>
          <ol class="speech-roster" aria-label="发言顺序">${order.map((id, index) => {
            const player = state.players.find(p => p.id === id);
            if (!player) return "";
            return `<li class="speech-member ${id === speaker?.id ? "current" : index < currentIndex ? "finished" : ""}" title="${escapeHtml(player.name)}" ${id === speaker?.id ? 'aria-current="step"' : ""}>${seatPortraitMarkup(player.position, "speech-art", player.avatar)}<span>${escapeHtml(player.name)}</span><span aria-hidden="true">${id === state.leaderId ? icon("crown", 13) : index < currentIndex ? icon("check", 13) : ""}</span></li>`;
          }).join("")}</ol>
          ${isMyTurn ? `
            <button class="btn btn-secondary" data-action="end-speech">
              结束发言
            </button>
          ` : ""}
        </div>
      </div>
    `;
  }

  if (state.phase === "assassin") {
    const locked = lockedEvilWin(state);
    const holder = state.gun?.holder;
    const aiming = holder ? holder === myId : priv?.canAssassinate;
    const notice = locked ? "藏锋者已胜 · 命中再赢一场" : state.gun?.early ? "提前拔枪 · 失手炸膛" : "";
    if (!aiming) {
      const name = state.players.find(p => p.id === holder)?.name;
      return `<p class="stage-wait" role="status">${name ? `${escapeHtml(name)} 瞄准中` : "刺客瞄准中"}${notice ? `<span class="final-strike">${notice}</span>` : ""}</p>`;
    }
    const target = state.players.find(p => p.id === pendingAssassinTarget);
    return `
      <div class="action-panel">
        <div class="action-content">
          ${notice ? `<p class="final-strike">${notice}</p>` : ""}
          <p class="assassin-target">${target ? `已选 ${escapeHtml(target.name)}` : formatRoleText("瞄准梅林")}</p>
          <button class="btn btn-danger" data-action="assassinate" ${target && priv?.canAssassinate ? "" : "disabled"}>${icon("target")} ${holder ? "开枪" : "确认刺杀"}</button>
        </div>
      </div>
    `;
  }

  if (state.phase === "result") {
    const winnerText = `${FACTION_NAMES[state.winner ?? "evil"]}胜利`;
    // Only tables with house rules come back to the lobby by themselves once every guest is ready.
    const guests = state.tableRules ? state.players.filter(player => !player.isHost && player.connected) : [];
    const readyGuests = guests.filter(player => player.ready).length;
    return `
      <section class="action-panel game-settlement" aria-label="对局结算">
        <div class="action-content">
          <header class="settlement-heading ${state.winner ?? "evil"}">
            <span class="settlement-emblem" aria-hidden="true">${icon(state.winner === "good" ? "crown" : "swords", 30)}</span>
            <p class="settlement-kicker">游戏结束</p>
            <h2>${winnerText}</h2>
            <p class="settlement-reason">${escapeHtml(formatSettlement(state))}</p>
            <div class="result-score"><span>${state.score.success} 次成功</span><span>${state.score.fail} 次失败</span></div>
          </header>
          <div class="result-roster">${(["good", "evil"] as const).map(side => {
            const members = state.revealedRoles.filter(role => role.side === side);
            if (!members.length) return "";
            return `<section class="result-side" style="--members:${members.length}">
              <h3 class="${side}-text">${icon("shield",22)} ${FACTION_NAMES[side]}</h3>
              ${members.map(r => {
                const seat = state.players.find(p => p.id === r.playerId);
                return `<div class="result-player">
                ${portraitMarkup(rolePortraitCell(r.role, r.servantVariant), "roster-art")}
                ${recordMarkup(seat?.record)}
                <strong>${escapeHtml(seat?.name ?? "")}</strong><span>${escapeHtml(formatRoleName(r.roleName))}</span>
              </div>`;
              }).join("")}
            </section>`;
          }).join("")}</div>
          <div class="settlement-actions">
          <button class="btn btn-secondary" data-action="review">查看记录</button>
          ${me.isHost ? `
            <button class="btn btn-primary" data-action="restart">
              返回房间
            </button>
          ` : guests.length ? `
            <button class="btn ${me.ready ? "btn-secondary" : "btn-primary"}" data-action="ready" aria-pressed="${me.ready}">
              ${me.ready ? "已准备" : "准备下一局"}
            </button>
          ` : ""}
          </div>
          ${!me.isHost && guests.length ? `<p class="settlement-ready-note">已准备 ${readyGuests} / ${guests.length} · 全员准备后返回大厅</p>` : ""}
        </div>
      </section>
    `;
  }

  return "";
}
