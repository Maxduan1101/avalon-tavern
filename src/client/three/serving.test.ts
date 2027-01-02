import { expect, it } from "vitest";
import * as T from "three";
import { BAR } from "../../shared/floorPlan";
import { glassHeight } from "../../shared/glassSpot";
import { GlassTray } from "./serving";

it("slides a cup on the oak lip onto the counter without accepting points behind it", () => {
  const camera = new T.PerspectiveCamera();
  const tray = new GlassTray(new T.Scene());
  const hit = (z: number) => {
    camera.position.set(2.58, 3, z);
    camera.rotation.x = -Math.PI / 2;
    camera.updateMatrixWorld();
    return tray.target(camera, new T.Vector2());
  };
  const glass = hit(BAR.back - .05);
  expect(glass?.y).toBe(BAR.top);
  expect(glass && glassHeight(glass.x, glass.z)).toBe(BAR.top);
  expect(hit(BAR.back - .4)).toBeUndefined();
});
