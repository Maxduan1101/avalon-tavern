import { describe, expect, it, vi } from "vitest";
import type { PublicNight, PublicRoomState, QuestHistoryEntry } from "../../shared/game";
import { profile } from "../../shared/tableProfile";
import { direction } from "../bartender";
import type { GameViewContext } from "./context";

vi.mock("../icons", () => ({ icon: (name: string) => `<svg data-icon="${name}"></svg>` }));
const { missionCardSlots, renderRoundTable, seatVoteToken } = await import("./table");

const ids = ["p_a", "p_b", "p_c", "p_d", "p_e"];
const approvedVote: QuestHistoryEntry = {
  type: "vote", quest: 1, leader: "p_a", team: ["p_a", "p_b"], approvals: 3, rejections: 2, result: "success",
  voteDetails: [
    { playerId: "p_a", approved: true }, { playerId: "p_b", approved: true }, { playerId: "p_c", approved: false },
    { playerId: "p_d", approved: true }, { playerId: "p_e", approved: false },
  ],
};

function state(overrides: Partial<PublicRoomState> = {}): PublicRoomState {
  return {
    phaseId: `phase_${"a".repeat(32)}`, roomCode: "ABCDE", phase: "team",
    players: ids.map((id, position) => ({ id, name: `P${position}`, isHost: position === 0, connected: true, position, ready: true })),
    hostId: "p_a", targetPlayerCount: 5, localUrls: [], leaderId: "p_a", questIndex: 0, teamSize: 2, requiredFails: 1,
    rejectCount: 0, score: { success: 0, fail: 0 }, proposal: [], voteSubmitted: [], missionSubmitted: [], history: [],
    winner: null, winnerReason: "", revealedRoles: [], servantCounts: null, speechOrder: [], timer: null,
    ...overrides,
  };
}

function context(publicState: PublicRoomState, extra: Partial<GameViewContext> = {}): GameViewContext {
  return {
    publicState, privateState: null, identity: { playerId: "p_a" }, pendingTeam: new Set(), pendingQuestIndex: 0,
    pendingAssassinTarget: null, pendingActions: new Set(), serverConnected: true, roleConfigurationExpanded: false,
    hidePrivateRole: false, expandedVoteRecords: new Set(), ...extra,
  };
}

describe("public night announcements", () => {
  function night(step: PublicNight["step"], tableRules = profile(5)): PublicRoomState {
    return state({
      phase: "reveal", tableRules,
      night: { step, raised: 0, looking: false, done: [], paused: false, restless: 0 },
    });
  }

  it.each([
    ["peek", /看.*身份牌/],
    ["bow", /所有人.*闭眼/],
    ["evil", /刺客、莫甘娜.*睁眼.*确认/],
    ["gun", /刺客.*睁眼.*枪/],
    ["merlin", /梅林.*睁眼.*红烛.*坏人/],
    ["percival", /派西维尔.*睁眼.*蓝烛.*梅林.*莫甘娜/],
    ["kin", /平民.*睁眼.*同伴/],
    ["together", /所有人.*睁眼/],
    ["dawn", /天亮.*睁眼/],
  ] as const)("announces %s at the table without naming players or showing a timer", (step, prompt) => {
    const room = night(step, profile(step === "kin" ? 6 : 5));
    const guide = direction(room)!;
    expect(guide.cue).toBe(step);
    expect(guide.line).toMatch(prompt);
    expect(guide.line).not.toMatch(/P\d|p_[a-e]|渡鸦点名/);
    const table = renderRoundTable(context(room), ids[0], "obsolete countdown");
    expect(table).toContain(guide.line);
    expect(table).not.toContain("obsolete countdown");
  });

  it("only names the roles who share the call under this table's rules", () => {
    const evil = direction(night("evil", profile(9)))!;
    expect(evil.line).toContain("莫德雷德");
    expect(evil.line).not.toContain("奥伯伦");
    const classic = direction(night("evil", profile(8, "classic")))!;
    expect(classic.line.match(/爪牙/g)).toHaveLength(1);
    expect(classic.line).not.toContain("莫甘娜");
    const cast = profile(5);
    cast.roles = ["merlin", "percival", "servant", "minion", "mordred"];
    const withoutAssassin = direction(night("evil", cast))!;
    expect(withoutAssassin.cue).toBe("allEvil");
    expect(withoutAssassin.line).toMatch(/爪牙、莫德雷德.*睁眼/);
    expect(withoutAssassin.line).not.toContain("刺客");
    expect(direction(night("percival", cast))!.line).not.toContain("莫甘娜");
  });

  it("stops calling for eyes to open during a disconnect or server recovery", () => {
    const room = night("evil");
    room.night!.paused = true;
    expect(direction(room)).toBeUndefined();
    room.night!.paused = false;
    room.recovery = { deadline: 30_000, connected: 1, expected: 5 };
    expect(direction(room)).toBeUndefined();
    expect(renderRoundTable(context(room), ids[0])).not.toContain("请睁眼");
  });
});

describe("round table staging", () => {
  it("keeps exact room totals in the roster, record book and settlement even beyond the stack limit", async () => {
    const { renderLobbyRoster } = await import("./identity");
    const { renderHistoryPanel } = await import("./history");
    const { renderActionPanel } = await import("./actions");
    const room = state({ phase: "lobby" });
    expect(renderLobbyRoster(context(room), ids[0])).not.toContain("inn-tally");
    room.players[0].record = { wins: 12, losses: 5 };
    room.players[1].isAI = true;
    room.players[1].name = "<friend>";
    const mark = 'aria-label="本桌 12 胜 5 负"';
    expect(renderLobbyRoster(context(room), ids[0])).toContain(mark);
    expect(renderRoundTable(context(room), ids[0])).toContain('class="inn-npc">NPC');
    room.phase = "team";
    const history = renderHistoryPanel(context(room));
    expect(history).toContain(mark);
    expect(history).toContain("&lt;friend&gt;");
    expect(history).toContain('aria-label="本桌 0 胜 0 负"');
    room.phase = "result";
    room.winner = "evil";
    room.revealedRoles = [{ playerId: ids[0], role: "assassin", side: "evil", roleName: "刺客", servantVariant: null }];
    expect(renderActionPanel(context(room), ids[0])).toContain(mark);
  });

  it("keeps cast votes face-down until the vote is decided", () => {
    const voting = state({ phase: "vote", proposal: ["p_a", "p_b"], voteSubmitted: ["p_a", "p_c"] });
    expect(ids.map(id => seatVoteToken(voting, id))).toEqual(["sealed", null, "sealed", null, null]);
  });

  it("turns every vote over during the mission the vote approved", () => {
    const mission = state({ phase: "mission", proposal: ["p_a", "p_b"], history: [approvedVote] });
    expect(ids.map(id => seatVoteToken(mission, id))).toEqual(["approve", "approve", "reject", "approve", "reject"]);
  });

  it("shows no tokens for a forced launch or outside voting and missions", () => {
    const forced = state({ phase: "mission", proposal: ["p_a", "p_b"], history: [{ ...approvedVote, voteDetails: [], forced: true }] });
    expect(seatVoteToken(forced, "p_a")).toBeNull();
    expect(seatVoteToken(state({ phase: "speech", history: [approvedVote] }), "p_a")).toBeNull();
  });

  it("lays one face-down card per submitted mission member", () => {
    expect(missionCardSlots(state({ phase: "mission", proposal: ["p_a", "p_b", "p_c"], missionSubmitted: ["p_b"] }))).toEqual({ placed: 1, total: 3 });
    expect(missionCardSlots(state({ phase: "vote", proposal: ["p_a", "p_b"] }))).toBeNull();
  });

  it("renders tokens, table cards and a re-keyed token once votes are revealed", () => {
    const voting = renderRoundTable(context(state({ phase: "vote", proposal: ["p_a", "p_b"], voteSubmitted: ["p_c"] })), "p_a");
    expect(voting).toContain('class="vote-token sealed" data-render-key="token:p_c:sealed"');

    const mission = renderRoundTable(context(state({ phase: "mission", proposal: ["p_a", "p_b"], missionSubmitted: ["p_a"], history: [approvedVote] })), "p_a");
    expect(mission).toContain('class="vote-token reject" data-render-key="token:p_c:open"');
    expect(mission.match(/class="table-card placed"/g)).toHaveLength(1);
    expect(mission.match(/class="table-card "/g)).toHaveLength(1);
  });

  it("marks the current speaker and the assassin's chosen target", () => {
    const speech = renderRoundTable(context(state({ phase: "speech", timer: { kind: "speech", label: "", deadline: 0, durationMs: 60_000, speakerId: "p_b" } })), "p_a");
    expect(speech.match(/class="seat-speaking"/g)).toHaveLength(1);

    const assassin = renderRoundTable(context(state({ phase: "assassin" }), { pendingAssassinTarget: "p_d" }), "p_a");
    expect(assassin).toContain('data-icon="crosshair"');
    expect(assassin).not.toContain("seat-selected");
    expect(assassin).toContain("刺杀目标");
    expect(assassin).not.toContain("任务队员");
  });
});
