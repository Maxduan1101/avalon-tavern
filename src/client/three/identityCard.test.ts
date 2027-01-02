import { afterEach, describe, expect, it, vi } from "vitest";
import * as T from "three";
import { seatSpot, TABLE } from "../../shared/floorPlan";
import { View } from "./camera";
import { CARD_RADIUS, COLS, IdentityCard, LENGTH, ROWS } from "./identityCard";
import { disposeAssets } from "./batch";

afterEach(() => vi.unstubAllGlobals());

function printingPress() {
  const sheets: Sheet[] = [];
  class Sheet extends EventTarget {
    naturalWidth = 1448;
    naturalHeight = 1086;
    complete = false;
    src = "";
    constructor() { super(); sheets.push(this); }
    load() { this.complete = true; this.dispatchEvent(new Event("load")); }
  }
  const noop = () => {};
  const ink = {
    save: noop, restore: noop, translate: noop, rotate: noop, scale: noop, fillRect: noop,
    beginPath: noop, roundRect: noop, stroke: noop, clip: noop, moveTo: noop, lineTo: noop, fill: noop,
    createLinearGradient: () => ({ addColorStop: noop }), fillText: vi.fn(), drawImage: vi.fn(),
  };
  vi.stubGlobal("Image", Sheet);
  vi.stubGlobal("document", { createElement: () => ({getContext: () => ink}) });
  return { sheets, ink };
}

describe("looking at the card on the felt", () => {
  it("prints one private face above the fold, even with other cards raised and a slow network", () => {
    const {sheets, ink} = printingPress();
    const back = new T.Texture();
    const mine = new IdentityCard(back), other = new IdentityCard(back);
    const face = (card: IdentityCard) => card.root.children[0] as T.Mesh<T.PlaneGeometry,T.MeshBasicMaterial>;
    expect(sheets).toHaveLength(2);
    expect(sheets[0].src).toContain("portraits");
    expect(sheets[1].src).toContain("guests");
    mine.identify("assassin",null,"moss");
    mine.curl(1);
    other.curl(1);
    expect(face(other).material.map).toBeNull();
    expect(ink.fillText.mock.calls.map(([text])=>text)).toContain("刺客");
    expect(ink.drawImage).not.toHaveBeenCalled();
    const map = face(mine).material.map!;
    const version = map.version;
    sheets[0].load();
    expect(map.version).toBeGreaterThan(version);
    mine.identify("assassin",null,"moss");
    expect(ink.drawImage).toHaveBeenCalledTimes(1);
    const [sheet,x,y,,,left,top,w,h] = ink.drawImage.mock.calls[0];
    expect(sheet).toBe(sheets[0]);
    expect(x).toBeLessThan(sheet.naturalWidth/4);
    expect(y).toBeGreaterThan(sheet.naturalHeight/2);
    expect(left+w).toBeLessThan(256);
    expect(top+h).toBeLessThan(250);
    mine.conceal();
    expect(face(mine).visible).toBe(false);
    expect(face(mine).material.map).toBeNull();
    disposeAssets(mine.root,other.root);
  });

  it("cancels deferred painting on concealment and replaces the portrait between servant variants", () => {
    const {sheets,ink} = printingPress();
    const card = new IdentityCard(new T.Texture());
    card.identify("servant","male","rose");
    card.conceal();
    sheets[0].load();
    expect(ink.drawImage).not.toHaveBeenCalled();
    sheets[1].load();
    card.identify("servant","male","rose");
    card.identify("servant","female","rose");
    expect(ink.drawImage.mock.calls.map(([sheet])=>sheet)).toEqual(sheets);
    disposeAssets(card.root);
  });

  it("leaves the far end in contact and preserves the length of every strip", () => {
    const card = new IdentityCard(new T.Texture());
    for (const amount of [0,.15,.5,.89,1,.58,0]) {
      card.curl(amount);
      const p = card.paper.attributes.position;
      for (const col of [0,COLS/2,COLS]) {
        let length = 0;
        for (let row=0; row<=ROWS; row++) {
          const i=row*(COLS+1)+col;
          if (row) length+=Math.hypot(p.getY(i)-p.getY(i-COLS-1),p.getZ(i)-p.getZ(i-COLS-1));
          if (row >= ROWS*.57) expect(p.getY(i)).toBeCloseTo(0,6);
          expect(p.getY(i)).toBeGreaterThanOrEqual(0);
        }
        expect(length).toBeCloseTo(LENGTH,6);
      }
      if (amount===1) expect(p.getY(0)).toBeGreaterThan(.28);
      if (amount===0) expect(p.getY(0)).toBe(0);
    }
    disposeAssets(card.root);
  });

  it.each([[390,844,366,635],[844,390,686,287],[1366,768,1128,654],[1920,1080,1660,960]])(
    "keeps the back tappable and the inscription upright for all seats at %d × %d",
    (width,height,w,h) => {
      vi.stubGlobal("matchMedia",()=>({matches:false}));
      const rect = { left:12,top:68,width:w,height:h } as DOMRect;
      const view = new View();
      const card = new IdentityCard(new T.Texture());
      const p = card.paper.attributes.position;
      const project = (x:number,y:number) => new T.Vector3().fromBufferAttribute(p,y*(COLS+1)+x)
        .applyMatrix4(card.root.matrixWorld).project(view.camera);
      for (const n of [5,6,7,8,9,10]) for(let i=0; i<n; i++) {
        const spot = seatSpot(i,n);
        view.setSeat(i,n);
        card.seat(spot.angle);
        card.root.updateMatrixWorld(true);
        expect(Math.hypot(card.rest.x,card.rest.z)).toBeCloseTo(CARD_RADIUS);
        view.peek=0;
        view.update(rect,undefined,1/60,width,height);
        expect(view.camera.position.distanceTo(new T.Vector3(spot.x,view.camera.position.y,spot.z))).toBeLessThan(.3);
        card.curl(0);
        const back = project(COLS/2,ROWS/2);
        const x = (back.x+1)*width/2, y = (1-back.y)*height/2;
        expect(x).toBeCloseTo(rect.left+w/2);
        expect(y).toBeGreaterThan(rect.top+h/2);
        expect(y).toBeLessThan(rect.top+h);
        expect(view.pick(x,y,[card.root])).toBeTruthy();
        view.peek=1;
        view.update(rect,undefined,1/60,width,height);
        expect(view.camera.position.y).toBeLessThan(TABLE.top+.75);
        card.curl(1);
        const left=project(0,2), right=project(COLS,2), bottom=project(COLS/2,13);
        expect(left.x).toBeGreaterThan(-1);
        expect(right.x).toBeLessThan(1);
        expect(right.x-left.x).toBeGreaterThan(.32);
        expect(left.y).toBeLessThan(1);
        expect(bottom.y).toBeLessThan(left.y);
        expect(bottom.y).toBeGreaterThan(-1);
      }
      view.dispose();
      disposeAssets(card.root);
    });
});
