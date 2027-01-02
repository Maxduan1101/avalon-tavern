import * as T from "three";
import { describe, expect, it } from "vitest";
import { TABLE, seatSpot } from "../../shared/floorPlan";
import type { PublicRoomState } from "../../shared/game";
import { profile } from "../../shared/tableProfile";
import { disposeAssets } from "./batch";
import { boardLayout, TableBoard } from "./board";

function table(n: number, phase: PublicRoomState["phase"]): PublicRoomState {
  return {
    players: Array.from({length: n}, (_, position) => ({
      id: String(position), position, isHost: !position, ready: true, name: String(position), connected: true,
    })),
    phase, targetPlayerCount: n, tableRules: profile(n), leaderId: "0", questIndex: 1,
    proposal: [], voteSubmitted: [], missionSubmitted: [], history: [],
    phaseId: "turn", roomCode: "ABCDEF", hostId: "0", localUrls: [], teamSize: 3, requiredFails: 1,
    rejectCount: 0, score: {success: 0, fail: 0}, winner: null, winnerReason: "", winnerDetails: undefined,
    revealedRoles: [], servantCounts: null, speechOrder: [], timer: null,
  };
}

describe("the brass mission seals", () => {
  it("rotates the rack to every chair and picks each round without selecting its neighbours", () => {
    const board = new TableBoard(() => new T.Texture());
    const ray = new T.Raycaster();
    for (let n = 5; n <= 10; n++) {
      const state = table(n, "team");
      const flags = state.players.map(() => true);
      for (const [seat, {id}] of state.players.entries()) {
        board.sync(state, id, flags);
        const {x, z} = seatSpot(seat, n, TABLE.seat + .08);
        const eye = new T.Vector3(x, 2.29, z);
        const {pieces, yaw} = boardLayout(state, id, flags);
        for (const [i, piece] of pieces.entries()) {
          const target = new T.Vector3(piece.x, TABLE.top + .11, piece.z)
            .applyAxisAngle(new T.Vector3(0, 1, 0), yaw);
          ray.set(eye, target.sub(eye).normalize());
          expect(board.questAt(ray), [n,seat,i].join("/")).toBe(i < 5 ? i : undefined);
          expect(Math.hypot(piece.x, piece.z) + piece.radius).toBeLessThan(TABLE.radius - .86);
        }
      }
    }
    board.sync(undefined, "", []);
    expect(board.root.visible).toBe(false);
    expect(board.questAt(ray)).toBeUndefined();
    disposeAssets(board.root);
  });

  it("marks a leader's draft for the whole table and keys out-of-order results by mission number", () => {
    const state = table(5, "team");
    const designs = (id: string, draft?: number) => boardLayout(state, id, [], draft).pieces.slice(0, 5).map(p => p.design);
    const changes = (a: number[], b: number[]) => a.flatMap((v, i) => v === b[i] ? [] : [i]);
    const initial = designs("0");
    expect(designs("3", 4)).toEqual(designs("0", 4));
    expect(changes(initial, designs("0", 4))).toEqual([1, 4]);
    state.history.push({type: "vote", quest: 3, team: [], result: "fail"});
    expect(designs("0")).toEqual(initial);
    state.history.push({type: "mission", quest: 3, team: [], result: "fail"});
    expect(changes(initial, designs("0"))).toEqual([2]);
    expect(boardLayout(state, "0", []).sizes).toEqual(state.tableRules!.sizes);
  });

  it("keeps numbered seats alongside the lamps without rendering votes or duplicate cards", () => {
    const state = table(10, "vote");
    const board = new TableBoard(() => new T.Texture());
    const pieces = () => boardLayout(state, "0", []).pieces;
    const initial = pieces();
    state.voteSubmitted = state.proposal = state.players.map(p => p.id);
    expect(pieces()).toEqual(initial);
    state.history.push({type: "vote", quest: 2, team: state.proposal,
      voteDetails: state.players.map(({id}) => ({playerId: id, approved: true}))});
    state.phase = "mission";
    expect(pieces()).toEqual(initial);
    state.missionSubmitted = ["0", "1"];
    board.sync(state, "0", []);
    const [rims, inlays] = board.root.children as T.Mesh[];
    expect((rims as T.InstancedMesh).count).toBe(6);
    expect(inlays.geometry.drawRange.count).toBe((6*2 + 10)*6);
    const uvs = inlays.geometry.attributes.uv.array.slice();
    state.missionSubmitted = ["8", "2"];
    board.sync(state, "0", []);
    expect(inlays.geometry.attributes.uv.array).toEqual(uvs);
    disposeAssets(board.root);
  });
});
