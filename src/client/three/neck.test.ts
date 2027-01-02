import * as T from "three";
import { describe, expect, it } from "vitest";
import { MAX_REACH } from "../../shared/tavern";
import { NeckPath } from "./neck";

describe("flexible neck",()=>{
  it.each([0,.54])("keeps both sockets fixed through turns and resets (rise %f)",rise=>{
    const path = new NeckPath(1,rise);
    const turn = new T.Quaternion().setFromEuler(new T.Euler(1.2,-1.56,0,"YXZ"));
    for(const span of [
      new T.Vector3(0,0,MAX_REACH),new T.Vector3(-MAX_REACH,0,0),
      new T.Vector3(0,2.1,0),new T.Vector3(0,-.58,0),new T.Vector3(),
    ]) {
      path.set(span,turn,1/60);
      path.sample(0);
      expect(path.center.length()).toBeLessThan(1e-6);
      for(let i=1;i<=32;i++) {
        path.sample(i/32);
        expect(path.frame.length()).toBeCloseTo(1,6);
        expect(Number.isFinite(path.center.length())).toBe(true);
      }
      expect(path.center.distanceTo(span)).toBeLessThan(1e-6);
    }
  });

  it("settles after a lateral change without shifting the held head",()=>{
    const path = new NeckPath(), q = new T.Quaternion();
    const span = new T.Vector3(0,0,3.4);
    path.set(span,q,1/60);
    span.x=1.2;
    path.set(span,q,1/60);
    path.sample(.5);
    expect(path.center.x).toBeLessThan(span.x/2);
    path.sample(1);
    expect(path.center.distanceTo(span)).toBeLessThan(1e-6);
    for(let i=0;i<90;i++) path.set(span,q,1/60);
    path.sample(.5);
    expect(path.center.x).toBeCloseTo(span.x/2,5);
  });
});
