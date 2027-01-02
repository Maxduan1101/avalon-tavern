import * as T from "three";
import { expect, it } from "vitest";
import { seatSpot } from "../../shared/floorPlan";
import { FIRE_MS, SHOT_MS, ShotTrail, shotCamera, shotCast } from "./shot";

it("only a failed early draw sends the impact back to the shooter", () => {
  for (const kind of ["assassinHit", "assassinMiss", "vetoLoss", "missionFailure"] as const) {
    for (const early of [true, false]) {
      const cast = shotCast({ gun: { holder: "a", early }, winnerDetails: { kind, targetPlayerId: "b" }, revealedRoles: [] })!;
      expect(cast.victim).toBe(early && kind === "assassinMiss" ? "a" : "b");
      expect(cast.aim).toBe("b");
      expect(cast.impact).toBeGreaterThan(FIRE_MS);
      expect(cast.impact).toBeLessThan(SHOT_MS);
    }
  }
  expect(shotCast({ gun: { holder: "a", early: true }, winnerDetails: { kind: "assassinTimeout" }, revealedRoles: [] })).toBeUndefined();
});

it("keeps both ends of the flight in frame from every seat, including portrait", () => {
  const camera = new T.PerspectiveCamera();
  for (const [w,h] of [[390,844],[844,390],[1366,850]]) {
    for (let n = 5; n <= 10; n++) for (let i = 1; i < n; i++) {
      const a = seatSpot(0,n), b = seatSpot(i,n);
      shotCamera(camera,a,b,0,w,h);
      for (const seat of [a,b]) {
        const screen = new T.Vector3(seat.x,2.06,seat.z).project(camera);
        expect(Math.abs(screen.x)).toBeLessThan(.8);
        expect(Math.abs(screen.y)).toBeLessThan(.8);
        expect(screen.z).toBeLessThan(1);
      }
    }
  }
});

it("lets spectators orbit the gun holder, bullet and impact on every redraw", () => {
  const camera = new T.PerspectiveCamera(), from = seatSpot(0, 7);
  for (const close of [undefined, 0, 1]) {
    const to = close === undefined ? undefined : seatSpot(3, 7);
    shotCamera(camera, from, to, close ?? 0, 390, 844);
    const initial = camera.position.clone();
    const drag = () => shotCamera(camera, from, to, close ?? 0, 390, 844, { yaw: .5, pitch: .15 });
    drag();
    const moved = camera.position.clone();
    expect(moved.distanceTo(initial)).toBeGreaterThan(1);
    expect(moved.y).toBeGreaterThan(initial.y);
    drag();
    expect(camera.position).toEqual(moved);
  }
});

it("advances the tracer from its own muzzle and removes it after the impact", () => {
  const trail = new ShotTrail(), camera = new T.PerspectiveCamera();
  const cast = shotCast({ gun: { holder:"a", early:false }, winnerDetails: { kind:"assassinHit", targetPlayerId:"b" }, revealedRoles:[] })!;
  const shot = { ...cast, start:0, origin:new T.Vector3(-3,2,0) };
  const update = (t:number) => trail.update(shot,t,{ x:3,z:0 },camera,false);
  update(FIRE_MS-1);
  expect(trail.root.visible).toBe(false);
  update(FIRE_MS);
  const [line, hit] = trail.root.children;
  expect(line.position.x).toBe(-3);
  update((FIRE_MS + cast.impact)/2);
  expect(Math.abs(line.position.x)).toBeLessThan(.5);
  expect(hit.visible).toBe(false);
  update(cast.impact);
  expect(line.visible).toBe(false);
  expect(hit.visible).toBe(true);
  expect(hit.position.x).toBeGreaterThan(2);
  update(SHOT_MS);
  expect(trail.root.visible).toBe(false);
});
