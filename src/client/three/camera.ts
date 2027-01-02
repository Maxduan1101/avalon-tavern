import type { HeadPose } from "../../shared/tavern";
import * as T from "three";
import { CARD_RADIUS } from "./identityCard";
import type { Fixture } from "../../shared/fixtures";
import { BAR, ROOM, SPOTS, TABLE, toUnit, seatSpot, settle, type Spot } from "../../shared/floorPlan";

const clamp = T.MathUtils.clamp;
const pi = Math.PI;
const floor = new T.Plane(new T.Vector3(0, 1, 0), 0);
const ray = new T.Raycaster();
const hit = new T.Vector3();

/** Where the camera is and what the player is doing with it. */
export type CameraMode = "seat" | "overview" | "follow" | "mix" | "aim";

const EYE = 2.29;
const SEAT_DISTANCE = TABLE.seat + .215;
const PITCH_SEAT = .30;   // glancing down from your seat at the table, with the neighbours in frame
const PITCH_TOP = .84;   // high enough to see the felt and low enough to recognise faces
const PITCH_DRAFT = .66;
const PITCH_FOLLOW = .27;

/**
 * Yaw convention shared with the motion code: a camera with `yaw` faces
 * (-sin yaw, -cos yaw) and its right hand points (cos yaw, -sin yaw).
 * A chair at angle `a` sits at (r sin a, -r cos a), so its inward yaw is pi - a.
 */
export const inwardYaw = (angle: number) => pi - angle;

export class View {
  readonly camera = new T.PerspectiveCamera(42, 1, .08, 60);
  /** Camera facing, used by the motion module to turn stick input into a heading. */
  yaw = pi;
  readonly live = true;
  mode: CameraMode = "seat";
  /** 0 = at the chair, 1 = full overview; fractional while easing. */
  private lift = 0;
  private liftTarget = 0;
  private lookYaw = 0;
  private seatClearance = 0;
  head?: HeadPose;
  canLook?: () => boolean;
  canWalk?: () => boolean;
  private freeCursor = false;
  get gaze() { return { yaw: this.lookYaw, pitch: this.lookPitch }; }
  turn(dx: number, dy: number) {
    this.lookYaw -= dx * 3.15 / this.width;
    this.lookPitch = clamp(this.lookPitch + dy * 1.65 / this.height, this.drafting ? -.28 : -.97, .89);
  }

  private lookPitch = 0;
  private orbit = 0;
  private orbitPitch = 0;
  private opening?: Fixture;
  get lookout() { return this.opening; }

  // Both cues use the same frame clock as the card and the dealer.
  peek = 0;
  bowed = 0;
  drafting = false;
  ballot = false;
  mission = false;
  dealing?: { elapsed: number; bartender: T.Vector3; collecting?:boolean; lights?:boolean; spread?:number; cards?:number };
  private dealerYaw = 0;

  /** Only the person pushing the window or door leans in to look outside. */
  lookOutside(f?:Fixture) {
    if (f && this.mode !== "follow") return;
    if (f) {
      this.yaw = f.rotation;
      this.orbit = this.orbitPitch = 0;
    }
    this.opening = f;
  }
  private pitch = PITCH_TOP;
  private seatIndex = 0;
  private seatCount = 1;
  private position = new T.Vector3(0, EYE, TABLE.seat + .6);
  private target = new T.Vector3(0, 1.05, 0);
  private aimAz = 0;
  private aimEl = 0;
  private abort = new AbortController();
  private fingers = new Map<number, T.Vector2>();
  private pinchLimit = 1;
  get pinching() { return this.raisable() && this.fingers.size > 1; }
  /** Once the thumb starts steering, another finger can freely turn the camera. */
  releasePointer(id: number) { this.fingers.delete(id); }
  private drag = false;
  private origin = new T.Vector2();
  private stage?: HTMLElement;
  private button: HTMLElement | null = null;
  private width = 1;
  private height = 1;
  private reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  /** Called with a walkable world point when the floor is tapped. */
  onFloor?: (x: number, z: number) => void;
  /** Dragging in aim mode reports a screen delta. */
  onAimDrag?: (dx: number, dy: number) => void;
  /** Rotation applied by the mixing close-up, driven by a drag. */
  mixTurn = 0;
  mixPitch = 0;
  serve = false;
  onTap?: (clientX:number,clientY:number)=>boolean;
  centerBar(){this.mixTurn=this.mixPitch=0;}
  private wide = 0;
  private wideTarget = 0;
  get roomView() { return this.mode === "overview" && this.wide > .2; }
  // The outer zoom looks across the room towards the bar. Preserve any manual pan.
  private get overheadYaw() {
    const turn = .24 - this.seatYaw;
    return this.yaw + this.wide * Math.atan2(Math.sin(turn), Math.cos(turn));
  }

  // Shot framing is recomputed each frame. Add the viewer's orbit to that frame.
  get shotOrbit() { return { yaw: this.yaw - this.seatYaw, pitch: this.pitch - PITCH_TOP }; }

  turnOverview(dx: number, dy: number) {
    this.yaw -= dx * 3.4 / this.width;
    const pitch = this.pitch + dy * 1.2 / this.height;
    this.pitch = this.drafting ? clamp(pitch, .51, .81) : clamp(pitch, .6, 1.35);
  }

  private zoomTo(amount: number) {
    // The wide room tour hides the pieces and nameplates. Keep them in reach during a draft.
    const zoom = clamp(amount, 0, this.drafting ? 1 : 2);
    if (zoom && !this.liftTarget) {
      this.pitch = this.drafting ? PITCH_DRAFT : PITCH_TOP;
      this.yaw = this.seatYaw + this.lookYaw;
    }
    this.liftTarget = Math.min(zoom, 1);
    this.wideTarget = Math.max(zoom - 1, 0);
    this.mode = zoom > 0 ? "overview" : "seat";
    this.sync();
  }

  /** Own chair position in floor-square coordinates (the server's seat). */
  seat() {
    const spot = seatSpot(this.seatIndex, this.seatCount);
    return toUnit(spot.x, spot.z);
  }

  get seatYaw() { return inwardYaw(2 * pi * this.seatIndex / this.seatCount); }
  /** Facing from the camera's point of view (follow rig) or the chair (seated rig). */
  get heading() { return this.mode === "follow" ? this.yaw + this.orbit : this.mode === "overview" ? this.overheadYaw : this.seatYaw + this.lookYaw; }
  /** The local actor's facing: toward the table when seated or aiming, along the camera when walking. */
  get actorYaw() { return this.mode === "follow" ? this.yaw + pi : this.seatYaw + pi; }

  setSeat(index: number, count: number) {
    if (index === this.seatIndex && count === this.seatCount) return;
    this.seatIndex = index;
    this.seatCount = Math.max(1, count);
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.orbit = 0;
    this.yaw = this.mode === "follow" ? this.yaw : this.seatYaw;
  }

  setMode(mode: CameraMode) {
    if (mode === this.mode) return;
    this.opening = undefined;
    this.mode = mode;
    if (mode !== "overview") this.liftTarget = this.lift = this.wideTarget = this.wide = 0;
    if (mode === "seat") this.yaw = this.seatYaw;
    if (mode === "overview") { this.pitch = PITCH_TOP; this.yaw = this.seatYaw; }
    if (mode === "follow") { this.orbit = 0; this.orbitPitch = 0; this.yaw = this.seatYaw + this.lookYaw; }
    if (mode === "mix") this.centerBar();
    if (mode === "aim") { this.aimAz = 0; this.aimEl = 0; }
    this.sync();
  }

  /** The follow button lights up while the camera is raised off the chair. */
  private sync() {
    this.button?.setAttribute("aria-pressed", String(this.raised));
  }

  raisable() { return this.mode === "seat" || this.mode === "overview"; }
  get raised() { return this.liftTarget > 0; }
  /** How far the camera is off the chair right now, 0..1. */
  get elevation() { return this.raisable() ? this.lift : 0; }

  /** Pull the camera up to the overview or settle it back into the chair. */
  raise(up: boolean) {
    this.opening = undefined;
    if (up && this.mode === "follow") {
      this.setMode("overview");
      this.lift = 1;
    }
    if (!this.raisable()) return;
    this.wideTarget = 0;
    this.liftTarget = up ? 1 : 0;
    this.mode = up ? "overview" : "seat";
    if (up) {
      this.pitch = this.drafting ? PITCH_DRAFT : PITCH_TOP;
      this.yaw = this.seatYaw;
      this.lookYaw = this.lookPitch = 0;
      this.wide = 0;
    }
    this.sync();
  }

  reset() {
    this.lookYaw = 0; this.lookPitch = 0; this.orbit = 0; this.orbitPitch = 0;
    if (this.raisable()) this.raise(false);
    else if (this.mode === "aim") { this.aimAz = 0; this.aimEl = 0; }
  }

  get looking() { return !!this.stage && (document.pointerLockElement === this.stage || this.freeCursor); }

  releaseLook() {
    this.freeCursor = false;
    if (this.stage && document.pointerLockElement === this.stage) document.exitPointerLock();
    this.stage?.removeAttribute("data-looking");
  }

  lockLook() {
    const stage=this.stage;
    if (!stage || this.mode !== "seat" || !this.canLook?.()) return;
    if (this.looking) return;
    const fallback=()=>{
      if (this.stage===stage && this.canLook?.() && this.mode==="seat" && !document.pointerLockElement) {
        this.freeCursor = true;
        stage.dataset.looking="fallback";
      }
    };
    if (!stage.requestPointerLock) return fallback();
    try { Promise.resolve(stage.requestPointerLock()).catch(fallback); }
    catch { fallback(); }
  }

  bind(stage: HTMLElement) {
    if (stage === this.stage) {
      this.button = stage.closest(".inn-play")?.querySelector("[data-camera=follow]") ?? null;
      this.sync();
      return;
    }
    this.dispose();
    this.stage = stage;
    this.abort = new AbortController();
    const signal = this.abort.signal;
    const play = stage.closest<HTMLElement>(".inn-play");
    this.button = play?.querySelector("[data-camera=follow]") ?? null;
    this.sync();
    play?.addEventListener("click", event => {
      if (this.drag && (event as MouseEvent).detail && stage.contains(event.target as Element) && !(event.target as Element).closest("button")) {
        event.stopImmediatePropagation();
        this.drag = false;
        return;
      }
      if ((event.target as Element).closest("[data-camera=reset]")) this.reset();
      if ((event.target as Element).closest("[data-camera=follow]")) this.raise(!this.raised);
    }, { capture: true, signal });
    // The WebGL background extends into the margins outside the seat labels.
    // A click there should feel identical to a click in the centre.
    play?.addEventListener("pointerup",event=>{
      if (event.target === play && event.pointerType === "mouse" && event.button===0 &&
          !this.fingers.size && !this.canWalk?.()) this.lockLook();
    },{signal});
    document.addEventListener("mousemove", event => {
      if (this.looking && this.mode === "seat" && this.canLook?.()) this.turn(event.movementX,event.movementY);
    }, { signal });
    document.addEventListener("pointerlockchange",()=>{
      this.freeCursor=false;
      if (document.pointerLockElement===stage && this.canLook?.() && this.mode==="seat") stage.dataset.looking="locked";
      else this.releaseLook();
    },{signal});
    window.addEventListener("blur",()=>this.releaseLook(),{signal});
    window.addEventListener("keydown",e=>{if (e.code==="Escape") this.releaseLook();},{signal});
    document.addEventListener("pointerlockerror",()=>{
      if (this.mode==="seat" && this.canLook?.() && !document.pointerLockElement) {
        this.freeCursor=true;
        stage.dataset.looking="fallback";
      }
    }, {signal});
    stage.addEventListener("wheel", event => {
      if (this.dealing || this.peek > 0 || this.mode === "aim" || this.mode === "mix") return;
      event.preventDefault();
      if (this.mode === "seat" || this.mode === "overview") {
        // Scrolling up zooms in toward the chair, scrolling down pulls back to the whole table.
        if (!event.deltaY || stage.hasAttribute("data-shot")) return;
        this.zoomTo(this.liftTarget + this.wideTarget + (event.deltaY < 0 ? -.5 : .5));
      } else if (this.mode === "follow") {
        this.orbitPitch = clamp(this.orbitPitch + event.deltaY * .0012, -.3, .5);
      }
    }, { passive: false, signal });
    stage.addEventListener("pointerdown", event => {
      if (this.looking || this.dealing || this.peek > 0 || event.button !== 0 || (event.target as Element).closest("button,[data-table-hit]")) return;
      const point = new T.Vector2(event.clientX, event.clientY);
      if (!this.fingers.size) { this.drag = false; this.origin.copy(point); }
      else this.drag = true;
      // Let a single pinch stop at the playable table before hiding the nameplates.
      if (this.fingers.size === 1) this.pinchLimit = this.liftTarget === 1 ? 2 : 1;
      this.fingers.set(event.pointerId, point);
      if (!(event.target as Element).closest(".player-card[role=button]")) stage.setPointerCapture(event.pointerId);
    }, { signal });
    stage.addEventListener("pointermove", event => {
      const old = this.fingers.get(event.pointerId);
      if (!old) return;
      const next = new T.Vector2(event.clientX, event.clientY);
      const dx = next.x - old.x, dy = next.y - old.y;
      if (!this.drag && next.distanceTo(this.origin) < 6) return;
      this.fingers.set(event.pointerId, next);
      this.drag = true;
      if (!stage.hasPointerCapture(event.pointerId)) stage.setPointerCapture(event.pointerId);
      if (this.fingers.size > 1) {
        const other = Array.from(this.fingers.entries()).find(([id]) => id !== event.pointerId)?.[1];
        if (!other) return;
        // Pinch inward to pull back. Keep the previous pointer until both distances are known.
        const scale = old.distanceTo(other) / Math.max(1, next.distanceTo(other));
        if (this.raisable()) {
          const zoom = clamp(this.liftTarget + this.wideTarget + (scale - 1) * 2.2, 0, this.pinchLimit);
          if (!stage.hasAttribute("data-shot")) this.zoomTo(zoom);
        } else if (this.mode === "follow") this.orbitPitch = clamp(this.orbitPitch + (scale - 1) * 1.4, -.3, .5);
      } else if (this.mode === "aim") {
        this.onAimDrag?.(dx / this.width, dy / this.height);
      } else if (this.mode === "seat") {
        this.turn(dx,dy);
      } else if (this.mode === "overview") {
        this.turnOverview(dx,dy);
      } else if (this.mode === "follow") {
        this.orbit -= dx * (this.opening ? 1.48 : 2.8) / this.width;
        if (this.opening && Math.abs(this.orbit) > 1.06) this.lookOutside();
        this.orbitPitch = clamp(this.orbitPitch + dy * 1.4 / this.height, -.3, .5);
      } else if (this.mode === "mix") {
        this.mixTurn = clamp(this.mixTurn - dx * 6.2 / this.width, -7.2, 4.2);
        this.mixPitch = clamp(this.mixPitch + dy * 4.8 / this.height, -.78, 2.68);
      }
    }, { signal });
    window.addEventListener("pointerup", event => {
      if (!this.fingers.delete(event.pointerId)) return;

      if (this.drag || this.fingers.size || !stage.contains(event.target as Element)) return;
      if ((event.target as Element).closest(".player-card[role=button],button,[data-table-hit]")) return;
      this.tap(event.clientX, event.clientY, event.pointerType === "mouse");
    }, { signal });
    window.addEventListener("pointercancel", event => this.releasePointer(event.pointerId), { signal });
    window.addEventListener("lostpointercapture", event => {
      if (!stage.hasPointerCapture(event.pointerId)) this.releasePointer(event.pointerId);
    }, { signal });
    window.addEventListener("blur", () => this.fingers.clear(), { signal });
  }

  // Rendering fills the viewport. setViewOffset shifts the principal point into the stage.
  private fullWidth = 1;
  private fullHeight = 1;
  private ndc(clientX: number, clientY: number) {
    return new T.Vector2(clientX / this.fullWidth * 2 - 1, 1 - clientY / this.fullHeight * 2);
  }

  /** Both sides of the stage use the same item picking and tap-to-walk rules. */
  tap(clientX: number, clientY: number, mouse = false) {
    if (this.looking || this.onTap?.(clientX, clientY) || (this.drafting && !this.canWalk?.())) return;
    if (!this.canWalk?.()) {
      if (mouse && this.mode==="seat") this.lockLook();
      return;
    }
    if (this.mode !== "seat" && this.mode !== "overview" && this.mode !== "follow") return;
    const ndc = this.ndc(clientX, clientY);
    ray.setFromCamera(ndc, this.camera);
    if (!ray.ray.intersectPlane(floor, hit)) return;
    // Tapping the table walks up to its rim rather than into it.
    const r = Math.hypot(hit.x, hit.z), rim = TABLE.seat + .58 + .42 + .04;
    if (r < rim) { hit.x *= rim / Math.max(r, .001); hit.z *= rim / Math.max(r, .001); }
    const spot = settle(hit.x, hit.z);
    this.onFloor?.(spot.x, spot.z);
  }

  /** First hit among objects under a screen position, for picking the card, glasses and the gun. */
  pick(clientX: number, clientY: number, objects: T.Object3D[]) {
    const ndc = this.ndc(clientX, clientY);
    ray.setFromCamera(ndc, this.camera);
    return ray.intersectObjects(objects, true)[0];
  }

  aim() { return { az: this.aimAz, el: this.aimEl }; }
  nudgeAim(dAz: number, dEl: number) {
    this.aimAz = clamp(this.aimAz + dAz, -1.42, 1.42);
    this.aimEl = clamp(this.aimEl + dEl, -.34, .32);
  }

  /** World anchor of an interaction spot (for close-up targets and prompts). */
  static spot(spot: Spot) {
    const s = SPOTS[spot];
    return new T.Vector3(s.x, 0, s.z);
  }

  /**
   * `rect` is the stage box; `fullWidth`/`fullHeight` are the canvas size. When the stage is
   * narrower than the canvas or sits off to one side (panel open), the lens is shifted so the
   * table is centred on the stage, not on the window.
   */
  update(rect: DOMRect, focus: T.Vector3 | undefined, dt: number, fullWidth = rect.width, fullHeight = rect.height) {
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    const cam = this.camera;
    const dx = this.dealing ? 0 : ((fullWidth - rect.width) * .5 - rect.left) * (1-this.peek);
    const dy = this.dealing ? 0 : ((fullHeight - rect.height) * .5 - rect.top) * (1-this.peek);
    this.fullWidth = fullWidth;
    this.fullHeight = fullHeight;
    const k = this.reduced ? 1 : 1 - Math.exp(-dt * 9);
    this.lift += (this.liftTarget - this.lift) * k;
    this.wide += (this.wideTarget - this.wide) * k;
    if (Math.abs(this.liftTarget - this.lift) < .002) this.lift = this.liftTarget;
    // Frame the actual play area. A portrait screen needs extra horizontal room.
    const crowd = clamp((this.seatCount - 6) / 4, 0, 1);
    // Keep the upstream card/ballot lenses intact, with extra clearance
    // around the broad shoulders of animal guests during conversation.
    const head = this.head;
    const reach = head && !this.mission && !this.ballot && !this.dealing
      ? T.MathUtils.smoothstep(Math.hypot(head.x,head.y,head.z),0,1.32) * (1-this.peek) : 0;
    const wideSeat = head && !this.mission && !this.ballot && !this.drafting && !this.dealing ? 1 : 0;
    this.seatClearance = this.reduced ? wideSeat : T.MathUtils.damp(this.seatClearance,wideSeat,13,dt);
    const extra = this.seatClearance*(1-this.peek);
    const eyeHeight = EYE + crowd*.16 + extra*(.25+1.20*crowd);
    const seatDistance = SEAT_DISTANCE + extra*(1.42+.81*crowd);
    const fromChair = (a:number, radius:number, y:number) => {
      const eye = new T.Vector3(Math.sin(a)*radius,y,-Math.cos(a)*radius);
      if (head && reach) {
        const nose = new T.Vector3(head.x,2.12+head.y,head.z-TABLE.seat);
        eye.lerp(nose.applyAxisAngle(new T.Vector3(0,1,0),-a),reach);
      }
      return eye;
    };
    const chairPitch = this.mission ? .665 : this.ballot ? .71 : (PITCH_SEAT + crowd * .032 + extra*(.012+.148*crowd))*(1-reach);
    const close = Math.min(this.width * .81, this.height * .90, fullHeight * .69);
    const atTable = this.mode === "seat" || this.mode === "overview";
    const peripheral = atTable && this.seatCount === 5 && this.width > this.height ?
      T.MathUtils.lerp(.81,.383,T.MathUtils.smoothstep(this.width/this.height,1.1,1.54)) : .81;
    const far = this.drafting ? Math.min(this.width * .95, this.height * 1.07)
      : Math.min(this.width * 1.23, this.height * 1.36) * (1 - this.wide * .39);
    const other = this.mode === "mix" ? Math.min(this.width * 1.24, this.height * .89) :
      this.mode === "follow" ? Math.min(this.width * .86, this.height * .93) : Math.min(close,this.width*peripheral);
    const blend = this.lift * this.lift * (3 - 2 * this.lift);
    const lean = this.mode === "seat" ? this.peek : 0;
    const frame = T.MathUtils.lerp(this.mission ? Math.min(this.width*.84,this.height*1.64) : this.ballot ? Math.min(this.width * .87, this.height * .98) : other, far, blend);
    const spreading = this.dealing?.spread;
    const spread = spreading == null ? 0 : T.MathUtils.smoothstep(spreading,-190,500);
    const n = this.dealing?.cards ?? 0;
    const across = n>5 ? Math.ceil(n/2) : n;
    const showLens = Math.min(fullWidth * 3.24 / (Math.max(3,across)*.645+.47),fullHeight * (n>5 ? 1.11 : 1.32));
    const focal = this.dealing?.lights ? Math.min(fullWidth*.99,fullHeight*.98) :
      this.dealing ? T.MathUtils.lerp(Math.min(fullWidth * .89, fullHeight * .96),showLens,spread) :
      T.MathUtils.lerp(frame, Math.min(this.width * 1.09, fullHeight * 1.135), lean);
    const fov = T.MathUtils.radToDeg(2 * Math.atan(fullHeight * .5 / Math.max(1, focal)));
    if (cam.fov !== fov || cam.aspect !== fullWidth / fullHeight || !cam.view?.enabled ||
        cam.view.offsetX !== dx || cam.view.offsetY !== dy || cam.view.fullWidth !== fullWidth || cam.view.fullHeight !== fullHeight) {
      cam.fov = fov;
      cam.setViewOffset(fullWidth, fullHeight, dx, dy, fullWidth, fullHeight);
    }
    const lerpTo = (want: T.Vector3, rate = k) => { this.position.lerp(want, rate); return this.position; };

    if (this.dealing?.lights) {
      const yaw = this.seatYaw;
      cam.position.set(2.4*Math.sin(yaw),8.06,2.4*Math.cos(yaw));
      cam.lookAt(0,1.21,0);
    } else if (this.dealing) {
      // A low circular dolly inside the table follows each stop. Track only
      // the bearing so that the camera never bobs with the keeper's stride.
      const { bartender, elapsed, collecting } = this.dealing;
      const bearing=Math.atan2(bartender.x,-bartender.z);
      const delta=bearing-this.dealerYaw;
      this.dealerYaw=elapsed<140 || collecting
        ? bearing : this.dealerYaw+Math.atan2(Math.sin(delta),Math.cos(delta))*(1-Math.exp(-dt*7));
      const s=Math.sin(this.dealerYaw), c=Math.cos(this.dealerYaw);
      const wide=collecting ? 1-T.MathUtils.smoothstep(elapsed,755,1560) : 0;
      const arrival=collecting ? 0 : T.MathUtils.smoothstep(Math.hypot(bartender.x,bartender.z),5.4,7.43);
      const distance=1+wide*1.2;
      const target=3.13+crowd*.41+arrival*2.1-wide*1.14;
      this.position.set(-s*distance+c*.28,3.52+crowd*.72+wide*1.56+arrival*.88,c*distance+s*.28);
      this.target.set(s*target-c*.31,1.83+arrival*.42-wide*.28,-c*target-s*.31);
      if (spread) {
        // Travel in over the felt and keep the full spread inside narrow screens.
        this.position.lerp(new T.Vector3(-s*.81,3.94,c*.81),spread);
        this.target.lerp(new T.Vector3(s*2.17,1.50,-c*2.17),spread);
      }
      cam.position.copy(this.position);
      cam.lookAt(this.target);
    } else if (this.raisable() && (this.liftTarget > 0 || this.lift > .001)) {
      // Blend from the chair to a high orbit over the table.
      const a = 2 * pi * this.seatIndex / this.seatCount;
      const seatEye = fromChair(a,seatDistance,eyeHeight);
      const turn = this.overheadYaw;
      const dist = this.drafting ? 8.6 : 14.7 + this.wide * 3;
      const high = new T.Vector3(Math.sin(turn) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(turn) * Math.cos(this.pitch)).multiplyScalar(dist);
      const s = this.lift * this.lift * (3 - 2 * this.lift);
      // Spherical-ish blend: lift the camera up and pull it back along the look direction.
      const top = high.clone().setY(high.y + .8);
      const pos = seatEye.clone().lerp(top, s);
      pos.y = seatEye.y + (top.y - seatEye.y) * s;
      this.position.copy(pos);
      const lookYaw = this.seatYaw + this.lookYaw;
      const near = new T.Vector3(-Math.sin(lookYaw) * Math.cos(chairPitch + this.lookPitch), -Math.sin(chairPitch + this.lookPitch), -Math.cos(lookYaw) * Math.cos(chairPitch + this.lookPitch));
      const nearTarget = seatEye.clone().addScaledVector(near, 4);
      const farTarget = new T.Vector3(0, .9, 0);
      this.target.copy(nearTarget).lerp(farTarget, s);
      cam.position.copy(this.position);
      cam.lookAt(this.target);
    } else if (this.mode === "seat") {
      const a = 2 * pi * this.seatIndex / this.seatCount;
      // Pitch first, then let the shoulders follow. The card remains on the
      // same radial line through the chair even when coming from a side glance.
      const radius = (this.mission ? 3.66 : seatDistance) - .625 * lean * lean - .16*this.bowed;
      const height = T.MathUtils.lerp(this.mission ? TABLE.top+.83 : eyeHeight - .21*this.bowed, TABLE.top + .668, lean);
      const eye = fromChair(a,radius,height);
      const yaw = this.seatYaw + Math.atan2(Math.sin(this.lookYaw),Math.cos(this.lookYaw)) * (1-lean);
      const pitch = T.MathUtils.lerp(T.MathUtils.lerp(chairPitch + this.lookPitch,.85,this.bowed),
        Math.atan2(height - TABLE.top - .196, radius - CARD_RADIUS), lean);
      const dir = new T.Vector3(-Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
      this.position.copy(eye);
      this.target.copy(eye).addScaledVector(dir, 4);
      cam.position.copy(this.position);
      cam.lookAt(this.target);
    } else if (this.mode === "follow" && this.opening) {
      const f=this.opening, angle=this.heading;
      const height=f.sill + f.height * .56;
      const distance=Math.min(2.1, f.width * (fullWidth < fullHeight ? .67 : .59));
      const eye=new T.Vector3(f.x+Math.sin(f.rotation)*distance,height,f.z+Math.cos(f.rotation)*distance);
      const target=eye.clone().sub(new T.Vector3(Math.sin(angle),this.orbitPitch+.17,Math.cos(angle)).multiplyScalar(4));
      this.position.lerp(eye,k);
      this.target.lerp(target,k);
      cam.position.copy(this.position);
      cam.lookAt(this.target);
    } else if (this.mode === "follow" && focus) {
      const yaw = this.heading;
      const pitch = PITCH_FOLLOW + this.orbitPitch;
      const target = new T.Vector3(focus.x, focus.y + 1.46, focus.z);
      const back = new T.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(5.6);
      const want = target.clone().add(back);
      // Lift above the back bar and the walls instead of pushing the lens into the actor.
      const north = want.x > BAR.west - .3 && want.x < BAR.east + .3 ? BAR.back - 1.05 : ROOM.north + .55;
      const x = clamp(want.x, ROOM.west + .55, ROOM.east - .55), z = clamp(want.z, north, ROOM.south - .55);
      const excess = Math.hypot(x - want.x, z - want.z);
      const overBar = z < BAR.front && x > BAR.west - .3 && x < BAR.east + .3;
      if (overBar) target.y += clamp((BAR.front - z) * .25, 0, .56);
      want.set(x, clamp(want.y + Math.min(overBar ? .71 : 3.4, excess * .66), overBar ? 3.05 : .88, ROOM.height - .25), z);
      lerpTo(want, 1 - Math.exp(-dt * 8));
      this.target.lerp(target, 1 - Math.exp(-dt * 12));
      cam.position.copy(this.position);
      cam.lookAt(this.target);
    } else if (this.mode === "mix") {
      const s = SPOTS.mix;
      const eye = this.serve ? new T.Vector3(s.x,1.91,BAR.front+.71) :
        new T.Vector3(s.x + this.mixTurn, BAR.top+1.08+this.mixPitch*.26, BAR.front + 2.15);
      const anchor = this.serve ? new T.Vector3(s.x,1.572,BAR.front-.31) :
        new T.Vector3(s.x+this.mixTurn, BAR.top+.75+this.mixPitch, BAR.back-1.5);
      const settle = this.serve && !this.reduced ? 1-Math.exp(-dt*5) : k;
      this.position.lerp(eye, settle);
      this.target.lerp(anchor, settle);
      cam.position.copy(this.position);
      cam.lookAt(this.target);
    } else if (this.mode === "aim" && focus) {
      // Over the assassin's shoulder, looking down the barrel.
      const heading = this.actorYaw;
      const fwd = new T.Vector3(Math.sin(heading), 0, Math.cos(heading));
      const right = new T.Vector3(-Math.cos(heading), 0, Math.sin(heading));
      const eye = new T.Vector3(focus.x, focus.y + 1.96, focus.z).addScaledVector(fwd, -.55).addScaledVector(right, .16);
      const az = heading + this.aimAz;
      const dir = new T.Vector3(Math.sin(az) * Math.cos(this.aimEl), Math.sin(this.aimEl), Math.cos(az) * Math.cos(this.aimEl));
      this.position.lerp(eye, 1 - Math.exp(-dt * 10));
      this.target.lerp(eye.clone().addScaledVector(dir, 6), 1 - Math.exp(-dt * 16));
      this.yaw = heading;
      cam.position.copy(this.position);
      cam.lookAt(this.target);
    } else if (focus) {
      // A mode without a rig (e.g. aim requested before the actor exists): hold the overview.
      this.target.lerp(new T.Vector3(0, .9, 0), k);
      cam.position.copy(this.position);
      cam.lookAt(this.target);
    }
    cam.updateMatrixWorld();
  }

  dispose() {
    this.releaseLook();
    this.abort.abort();
    this.fingers.clear();
    this.stage = undefined;
    this.button = null;
  }
}
