import * as T from "three";
import { TABLE } from "../../shared/floorPlan";
import { spreadAt, SPREAD_MS, turnAt, TURN_MS } from "../../shared/dealClock";
import { missionPrint } from "./ballots";
import { WIDTH, LENGTH } from "./identityCard";

const { smoothstep: ease, lerp } = T.MathUtils;
const half = Math.PI/2;

export function revealLayout(n: number, i: number, elapsed: number) {
  const row = n > 5 && i >= Math.ceil(n/2) ? 1 : 0;
  const columns = n > 5 ? (row ? Math.floor(n/2) : Math.ceil(n/2)) : n;
  const x = (i - (columns-1)/2) * .645;
  const z = (n > 5 ? row ? -1.50 : -2.47 : -2.26) + x*x*.087;
  const run = elapsed - spreadAt(n);
  const slide = ease(run-i*12,0,SPREAD_MS-n*12);
  const flip = ease(elapsed-turnAt(n,i),0,TURN_MS);
  const side = x>0 ? 1 : -1;
  const tilt = flip*(n>5 ? .43 : .63);
  const roll = -side*Math.PI*(flip<.5 ? flip : flip-1);
  const height = TABLE.top+.017 + Math.sin(flip*Math.PI)*.32 + Math.sin(tilt)*LENGTH*.5;
  return {x,z,slide,flip,side,tilt,roll,height};
}

/** Only the shuffled public multiset reaches this tray. No seats or votes. */
export class Showdown {
  readonly root = new T.Group();
  private readonly geometry = new T.PlaneGeometry(WIDTH,LENGTH);
  private readonly papers: T.Mesh<T.PlaneGeometry,T.MeshBasicMaterial>[] = [];
  private readonly prints = new Map<string,T.MeshBasicMaterial>();

  constructor() { this.root.visible=false; }

  private print(face: "success"|"fail"|"back") {
    let material = this.prints.get(face);
    if (!material) {
      const map = missionPrint(face === "back" ? face : face === "success" ? "mission-success" : "mission-fail");
      material = new T.MeshBasicMaterial({map, alphaTest:.42, toneMapped:false, side:T.DoubleSide});
      this.prints.set(face,material);
    }
    return material;
  }

  tick(cards: readonly ("success"|"fail")[], age: number, host:T.Vector3) {
    const n=cards.length;
    this.root.visible = n > 0 && age >= spreadAt(n);
    if (!this.root.visible) return;
    const radius = Math.hypot(host.x,host.z);
    this.root.rotation.y = Math.atan2(-host.x,-host.z);
    while (this.papers.length < n) {
      const paper = new T.Mesh(this.geometry,this.print("back"));
      paper.castShadow=true;
      this.root.add(paper);
      this.papers.push(paper);
    }
    this.papers.forEach((paper,i)=>{
      paper.visible = i < n;
      if (!paper.visible) return;
      const {x,z,slide,flip,tilt,roll,height} = revealLayout(n,i,age);
      paper.position.set(x*slide,lerp(1.59+i*.003,height,slide),lerp(.84-radius,z,slide));
      paper.rotation.set(-half+tilt,roll,0);
      paper.material = this.print(flip<.5 ? "back" : cards[i]);
    });
  }

  dispose() {
    this.root.removeFromParent();
    this.geometry.dispose();
    for (const mat of this.prints.values()) { mat.map?.dispose(); mat.dispose(); }
  }
}
