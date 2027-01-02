import type { PlayerPublic } from "../shared/game";
import type { MovePose, TableMove } from "../shared/tavern";
import { along, MAX_TRAVEL_MS, type Point, type WalkPlan } from "../shared/walkPlan";
import type { DrinkEffects } from "../shared/drinks";
import { airspace, findPath, settle, toUnit, toWorld } from "../shared/floorPlan";
import { canFly, FLIGHT_HEIGHT, stride, HOP_MS, JUMP_V, WALK_SPEED, step, underfoot, type Move } from "../shared/parkour";
import "./tavernMotion.css";

export type Motion = {
  /** Floor-square position in [0,1]²; absent while seated. */
  position?: Point;
  plan?: WalkPlan;
  pawn?: HTMLElement;
  jumpAt?: number;
  flying?: boolean;
  idleTimer?: number;
  /** Heading in radians for DOM pawns. */
  yaw?: number;
  moving?: boolean;
};

const keys: Record<string, string> = {
  KeyA: "left", KeyD: "right", KeyW: "up", KeyS: "down", Space: "jump", KeyR: "sit",
  ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down",
};
const directions = new Set(["up", "down", "left", "right"]);
const clamp = (n: number) => Math.max(0, Math.min(1, n));
export interface StageView {
  /** Camera facing in radians, so "up" on the stick walks away from the camera. */
  yaw: number;
  readonly heading?: number;
  readonly mode?: string;
  /** The camera keeps two stationary stage touches for a pinch until a thumb starts moving. */
  readonly pinching?: boolean;
  releasePointer?(id: number): void;
  tap?(clientX: number, clientY: number): void;
  /** Own seat in floor-square coordinates. */
  seat(): Point;
  /** True when the stage is 3D: motion then simulates in world units and lets the view draw actors. */
  live?: boolean;
  /** Input the player is pushing right now: x right, y forward, already camera-rotated. */
  drive?(x: number, y: number): void;
  /** A click/tap on the floor to walk to, in world units. */
  go?(x: number, z: number): void;
  jump?(): void;
}

// The thumb moves continuously, including between the eight compass directions.
export function stickVector(x: number, y: number, radius: number): Point {
  const d = Math.hypot(x, y);
  if (radius <= 0 || d <= radius * .09) return { x: 0, y: 0 };
  const speed = clamp((d / radius - .09) / .91);
  return { x: speed * x / d, y: speed * y / d };
}

function keyboard(held: Set<string>) {
  return stickVector(Number(held.has("right")) - Number(held.has("left")),
    Number(held.has("down")) - Number(held.has("up")), 1);
}
type WorldPoint = { x: number; z: number };
type LocalPose = Move & { yaw: number; flying?: boolean };
const packetMs = 1000 / 6;
const editor = "input,textarea,select,[contenteditable=true]";
const overlay = "dialog[open],.modal-overlay,.role-reveal-overlay,.game-result-overlay,.mission-result-overlay";
const interactive = `${editor},button,a,summary,[role=button],[data-table-hit],.inn-actions,.inn-quests`;
type Thumb = {
  id: number; el: HTMLElement; capture: HTMLElement;
  cx: number; cy: number; radius: number; vector: Point;
  dock?: Point; moved: boolean; tapUntil: number;
};

/** Flat (no WebGL) fallback: unit-square walking scaled to the stage box. */
export function walk(position: Point, held: Set<string>, width: number, height: number, dt: number): Point {
  const { x, y } = flatVelocity(keyboard(held), width, height);
  const stepTime = Math.min(.05, Math.max(0, dt));
  return { x: clamp(position.x + x * stepTime), y: clamp(position.y + y * stepTime) };
}

function flatVelocity(v: Point, width: number, height: number): Point {
  if (width <= 0 || height <= 0) return { x: 0, y: 0 };
  const speed = Math.min(width, height) * .74;
  return { x: v.x * speed / width, y: v.y * speed / height };
}

function span(className: string): HTMLElement {
  const el = document.createElement("span");
  el.className = className;
  return el;
}

/** Server-authoritative snapshot of what the local player may do right now. */
export interface MotionRules {
  /** Everyone is called back to their chairs. */
  seated: boolean;
  /** Standing up is allowed at all (lobby, free talking). */
  free: boolean;
}

export class TavernMotion {
  private self = "";
  private walking = false;
  private stage: HTMLElement | null = null;
  private layer: HTMLElement | null = null;
  private players = new Map<string, PlayerPublic>();
  private bodies = new Map<string, HTMLElement>();
  private motions = new Map<string, Motion>();
  private pressed = new Map<string, string>();
  private frame = 0;
  private remoteFrame = 0;
  private stick?: Thumb;
  private velocity?: Point;
  private lastSent = -Infinity;
  private pending?: number;
  private view?: StageView;
  private goal?: Point;
  private queue: WorldPoint[] = [];
  private rules: MotionRules = { seated: false, free: true };
  /** World-unit simulation for 3D roaming. */
  private sim?: LocalPose;
  private lastPublished?: MovePose;
  private driveVector: Point = { x: 0, y: 0 };
  private simFrame = 0;
  private lastTick = 0;
  /** Callback for the world once the local pose changed (used to drive camera + publish). */
  onSelf?: () => void;

  pose(id: string) {
    return this.motions.get(id);
  }

  get localPose(): Readonly<LocalPose> | undefined { return this.sim; }

  get world() { return this.view; }
  set world(next: StageView | undefined) {
    if (this.view === next) return;
    // A running 3D simulation and a flat route must never drive the same player.
    if (!!this.view?.live !== !!next?.live && this.self) this.sit();
    this.view = next;
  }

  get roaming(): boolean {
    return !!this.motions.get(this.self)?.position || !!this.sim;
  }

  get destination() {
    return this.goal;
  }

  private area = { width: 0, height: 0 };

  constructor(private root: HTMLElement, private sendMove: (pose: MovePose) => void) {
    // Delegate once: morphdom may replace the controls during a keypress.
    window.addEventListener("keydown", event => {
      const action = keys[event.code];
      if (!action || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(editor) || (event.code === "Space" && target?.closest("button,[role=button],summary,a"))) return;
      if (!this.canMove()) return;
      event.preventDefault();
      if (directions.has(action)) target?.closest<HTMLElement>("button,[role=button],summary,a")?.blur();
      if (!event.repeat) this.press(event.code, action);
      else if (directions.has(action)) this.press(event.code, action);
    });
    window.addEventListener("keyup", event => this.release(event.code));
    window.addEventListener("pointerdown", event => {
      if (event.defaultPrevented || event.button !== 0 || !(event.target instanceof Element)) return;
      if (this.stick) this.stick.tapUntil = 0;
      const button = this.control(event.target);
      if (button) {
        // Sitting hides the walking controls. Keep the layout stable until the
        // tap's click, or a touch browser can retarget it to the Ready button.
        if (button.dataset.move === "sit" || !this.canMove()) return;
        event.preventDefault();
        this.press(String(event.pointerId), button.dataset.move!);
        return;
      }
      const dock = event.target.closest<HTMLElement>("[data-stick]");
      if (dock && this.root.contains(dock)) return this.beginStick(event, dock, dock);
      if (event.pointerType !== "touch" || event.target.closest(interactive)) return;
      const play = event.target.closest<HTMLElement>(".inn-play");
      if (!play || !this.root.contains(play)) return;
      const stage = this.stage?.contains(event.target) ? this.stage : null;
      if (stage && this.view?.pinching) {
        // Both fingers landed before either dragged. Leave the stage captures with the camera.
        if (this.stick?.capture === stage && !this.stick.moved) this.centerStick(true);
        return;
      }
      if (this.stick || event.clientX >= window.innerWidth / 2) return;
      const stick = play.querySelector<HTMLElement>("[data-stick]");
      if (stick) this.beginStick(event, stick, stage ?? play);
    });
    // Claim movement before the camera's stage listener can also pan with the thumb.
    window.addEventListener("pointermove", event => this.steer(event), { capture: true });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
      window.addEventListener(type, event => {
        const thumb = this.stick;
        if (!thumb || thumb.id !== event.pointerId) return;
        const tap = type === "pointerup" && !thumb.moved && thumb.capture === this.stage && performance.now() < thumb.tapUntil;
        this.centerStick();
        if (tap && this.canMove()) this.view?.tap?.(event.clientX, event.clientY);
        if (!this.pressed.size && !this.world?.live) this.stop();
      }, { capture: true });
    }
    window.addEventListener("click", event => {
      const action = this.control(event.target)?.dataset.move;
      if (!action || (action !== "sit" && event.detail !== 0) || !this.canMove()) return;
      this.press("click", action);
      this.release("click");
    });
    window.addEventListener("blur", () => this.stop());
    window.addEventListener("pagehide", () => this.stop());
    document.addEventListener?.("visibilitychange", () => { if (document.hidden) this.stop(); });
    window.addEventListener("focusin", event => {
      if (event.target instanceof Element && event.target.closest(editor)) this.stop();
    });
  }

  private beginStick(event: PointerEvent, el: HTMLElement, capture: HTMLElement) {
    if (this.stick || !this.canMove()) return;
    const rect = el.getBoundingClientRect();
    const radius = Math.min(rect.width, rect.height) * .345;
    if (!radius) return;
    event.preventDefault();
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    const dock = capture === el ? undefined : { x, y };
    const cx = dock ? event.clientX : x, cy = dock ? event.clientY : y;
    capture.setPointerCapture(event.pointerId);
    // A short tap still selects an item or walks to the floor. A resting thumb stays put.
    this.stick = { id: event.pointerId, el, capture, cx, cy, radius, dock, moved: false,
      vector: { x: 0, y: 0 }, tapUntil: performance.now() + 250 };
    if (dock) {
      el.dataset.floating = "";
      if (this.view?.mode === "follow") this.view.releasePointer?.(event.pointerId);
    }
    el.dataset.active = "";
    this.steer(event);
  }

  private steer(event: PointerEvent) {
    const thumb = this.stick;
    if (!thumb || thumb.id !== event.pointerId) return;
    if (!this.canMove()) return this.stop();
    const dx = event.clientX - thumb.cx, dy = event.clientY - thumb.cy;
    const scale = Math.min(1, thumb.radius / (Math.hypot(dx, dy) || 1));
    if (thumb.dock && (scale < 1 || event.type === "pointerdown")) {
      // A long swipe slides the base too, keeping a reversal within one thumb's reach.
      thumb.cx = event.clientX - dx * scale;
      thumb.cy = event.clientY - dy * scale;
      thumb.el.style.setProperty("--stick-left", thumb.cx - thumb.dock.x + "px");
      thumb.el.style.setProperty("--stick-top", thumb.cy - thumb.dock.y + "px");
    }
    thumb.el.style.setProperty("--stick-x", dx * scale + "px");
    thumb.el.style.setProperty("--stick-y", dy * scale + "px");
    thumb.vector = stickVector(dx, dy, thumb.radius);
    if (!thumb.moved && (thumb.vector.x || thumb.vector.y)) {
      thumb.moved = true;
      this.view?.releasePointer?.(thumb.id);
      if (this.goal && !this.world?.live) this.finish();
    }
    if (this.world?.live) {
      // On the 3D floor the simulator walks; the flat planner is not involved.
      if (thumb.vector.x || thumb.vector.y) {
        this.cancelRoute();
        this.startSim();
      }
      return;
    }
    if (thumb.vector.x || thumb.vector.y) this.start();
    else if (thumb.moved && !this.pressed.size) this.finish();
  }

  private centerStick(pinch = false) {
    if (!this.stick) return;
    const { el, id, capture } = this.stick;
    this.stick = undefined;
    delete el.dataset.active;
    delete el.dataset.floating;
    for (const axis of ["x", "y", "left", "top"]) el.style.removeProperty("--stick-" + axis);
    if (pinch) return;
    this.view?.releasePointer?.(id);
    if (capture.hasPointerCapture(id)) capture.releasePointerCapture(id);
  }

  private control(target: EventTarget | null) {
    const button = target instanceof Element && target.closest<HTMLElement>("[data-move]:not(:disabled)");
    return button && this.root.contains(button) ? button : null;
  }

  private available(): boolean {
    return !!this.stage?.offsetWidth && !!this.layer && this.players.has(this.self) && this.bodies.has(this.self) &&
      !document.hidden && !document.querySelector(overlay);
  }

  private canStand(): boolean {
    return !this.rules.seated && this.rules.free &&
      this.view?.mode !== "aim" && this.view?.mode !== "mix" && this.available();
  }

  private canMove(): boolean {
    return this.walking && this.canStand();
  }

  /** No visual, keyboard, floor or stick event may implicitly leave the chair. */
  enableWalking() {
    if (!this.canStand()) return false;
    this.walking = true;
    return true;
  }

  stand() {
    if (!this.enableWalking()) return;
    if (this.world?.live) this.startSim();
    else { this.standFlat(this.motion(this.self)); this.publish(false); }
  }

  /** Fed by the game view whenever the server state or phase changes. */
  setRules(rules: MotionRules): void {
    this.rules = rules;
    if (rules.seated || !rules.free) {
      this.walking=false;
      // The authoritative phase change also seats remote players. Do not
      // answer a server correction with another movement packet.
      if (this.roaming || this.stick || this.pressed.size) this.sit(false);
      for (const [id, motion] of this.motions) {
        if (id !== this.self && motion.position) this.receive({ playerId: id, seated: true, x: 0, y: 0, jump: false });
      }
    }
  }

  /** The view reports the direction the player is pushing (camera-relative). */
  push(x: number, y: number): void {
    if (!this.canMove()) return;
    this.driveVector = { x, y };
    if ((x || y) && this.world?.live) { this.cancelRoute(); this.startSim(); }
  }

  jump(): void {
    if (!this.world?.live || !this.canMove()) return;
    if (this.flight) {
      const sim = this.startSim(false);
      if (!sim.grounded && !sim.flying) return;
      this.cancelRoute();
      sim.flying = !sim.flying;
      sim.grounded = false;
      sim.vy = 0;
      if (!sim.flying) sim.vx = sim.vz = 0;
      this.publishSim(false);
      this.updateJumpButton();
      return;
    }
    if (this.sim?.grounded === false) return;
    const sim = this.startSim(false);
    sim.vy = JUMP_V;
    sim.grounded = false;
    this.publishSim(true);
  }

  walkTo(point: Point) {
    if (!this.canMove()) return;
    if (this.world?.live) {
      const { x, z } = toWorld(point);
      this.roamTo(x, z);
      return;
    }
    this.stop(false);
    this.goal = { x: clamp(point.x), y: clamp(point.y) };
    this.queue = [];
    this.start();
  }

  /** 3D path from the current world pose to a world point, computed by the view. */
  roamTo(x: number, z: number): void {
    if (!this.world?.live || !this.canMove()) return;
    const sim = this.startSim();
    const path = sim.flying ? [airspace(x, z)] : findPath(sim, { x, z });
    this.queue = path;
    this.goal = toUnit(path.at(-1)!.x, path.at(-1)!.z);
  }

  sync(myId: string, players: PlayerPublic[]): void {
    if (this.self && this.self !== myId) this.reset();
    this.self = myId;
    this.stage = this.root.querySelector(".inn-stage");
    this.layer = this.stage?.querySelector(".inn-roam") ?? null;
    this.bodies.clear();
    this.stage?.querySelectorAll<HTMLElement>("[data-body]").forEach(el => this.bodies.set(el.dataset.body!, el));
    const next = new Map(players.filter(p => p.connected).map(p => [p.id, p]));
    for (const [id, motion] of this.motions) {
      if (!next.has(id) || this.players.get(id)?.avatar !== next.get(id)?.avatar || (motion.pawn && motion.pawn.parentElement !== this.layer)) {
        this.unmount(id, motion);
      }
      if (!next.has(id)) this.motions.delete(id);
    }
    this.players = next;
    for (const [id, motion] of this.motions) this.paint(id, motion);
    this.markRoaming(!!this.motions.get(this.self)?.position);
    if (!this.available() || this.stick?.el.isConnected === false) this.stop();
  }

  reset(): void {
    this.flight = false;
    this.stride = 1;
    this.walking=false;
    this.stop(false);
    if (this.remoteFrame) window.cancelAnimationFrame(this.remoteFrame);
    this.remoteFrame = 0;
    this.sim = undefined;
    this.lastPublished = undefined;
    this.markRoaming(false);
    for (const [id, motion] of this.motions) this.unmount(id, motion);
    this.motions.clear();
    this.players.clear();
    this.bodies.clear();
    this.lastSent = -Infinity;
    this.self = "";
    this.stage = this.layer = null;
    this.view = undefined;
    this.rules = { seated: false, free: true };
    this.onSelf?.();
  }

  receive(pose: TableMove): void {
    if (pose.playerId === this.self) {
      if (pose.seated && this.roaming) this.sit(false);
      return;
    }
    // The server may replay a walker's position just before the first snapshot.
    const motion = this.motion(pose.playerId);
    motion.flying = !pose.seated && pose.flying;
    motion.position = pose.seated ? undefined : { x: pose.x, y: pose.y };
    motion.plan = motion.position && pose.route ? { origin: motion.position, target: pose.route, at: performance.now() } : undefined;
    if (motion.plan && !this.remoteFrame) this.remoteFrame = window.requestAnimationFrame(this.advancePeers);
    if (pose.jump) motion.jumpAt = performance.now();
    else if (pose.seated || pose.flying) motion.jumpAt = undefined;
    this.paint(pose.playerId, motion, !pose.seated);
  }

  private advancePeers = (now: number) => {
    this.remoteFrame = 0;
    for (const [id, motion] of this.motions) {
      if (id === this.self || !motion.plan) continue;
      const before = motion.position;
      motion.position = along(motion.plan, now);
      if (before && motion.position) motion.yaw = Math.atan2(motion.position.x - before.x, motion.position.y - before.y);
      this.paint(id, motion, true);
      if (now >= motion.plan.at + motion.plan.target.ms) motion.plan = undefined;
      else if (!this.remoteFrame) this.remoteFrame = window.requestAnimationFrame(this.advancePeers);
    }
  };

  private motion(id: string): Motion {
    let motion = this.motions.get(id);
    if (!motion) this.motions.set(id, motion = {});
    return motion;
  }

  private press(key: string, action: string) {
    const now = performance.now();
    if (action === "sit") {
      this.sit();
    } else if (action === "jump") {
      if (this.world?.live) { this.jump(); return; }
      const motion = this.motion(this.self);
      if (now - (motion.jumpAt ?? -Infinity) < HOP_MS) return;
      motion.jumpAt = now;
      this.paint(this.self, motion);
      this.publish(true);
    } else if (directions.has(action)) {
      if (this.world?.live) {
        this.cancelRoute();
        this.pressed.set(key, action);
        this.startSim();
      } else {
        if (this.goal) this.stop(false);
        this.pressed.set(key, action);
        this.start();
      }
    }
  }

  /** Which way the player wants to go in world units, from keyboard and stick. */
  private currentDrive(): Point {
    const stick = this.stick?.vector;
    const key = keyboard(new Set(this.pressed.values()));
    const pushing = this.pressed.size > 0 || (stick && (stick.x || stick.y));
    if (!pushing) return this.driveVector;
    // Screen-space: right is +x, down is +y (toward the camera).
    const raw = stick && (stick.x || stick.y) ? stick : key;
    return { x: raw.x, y: raw.y };
  }

  private cancelRoute() {
    this.queue.length = 0;
    this.goal = undefined;
  }

  sit(send = true): void {
    this.walking=false;
    const wasRoaming = this.roaming;
    this.stop(false);
    this.sim = undefined;
    this.lastPublished = undefined;
    const motion = this.motions.get(this.self);
    if (!motion) { this.markRoaming(false); return; }
    motion.position = motion.plan = undefined;
    motion.flying = false;
    motion.jumpAt = undefined;
    motion.moving = false;
    this.paint(this.self, motion);
    this.markRoaming(false);
    if (wasRoaming && send) {
      const seat = this.world?.seat() ?? { x: .5, y: .5 };
      this.sendMove({ ...seat, jump: false, seated: true });
    }
    this.onSelf?.();
  }

  /** Stand on the free floor immediately behind the chair before the first move. */
  private startSim(publish = true) {
    if (!this.sim) {
      const seat = this.world?.seat() ?? { x: .5, y: .5 };
      const { x, z } = toWorld(seat);
      const w = settle(x, z);
      this.sim = { ...w, vx: 0, vz: 0, y: 0, vy: 0, grounded: true, yaw: Math.atan2(w.x, w.z) };
      this.markRoaming(true);
      const motion = this.motion(this.self);
      motion.position = toUnit(w.x, w.z);
      this.onSelf?.();
      if (publish) this.publishSim(false);
    }
    if (!this.simFrame) { this.lastTick = performance.now(); this.simFrame = window.requestAnimationFrame(this.tickSim); }
    return this.sim;
  }

  /** Screen-space push (x right, y down) turned into a world-space heading for the current camera. */
  private worldDrive(wish: Point, yaw: number): WorldPoint {
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
    return { x: rx * wish.x - fx * wish.y, z: rz * wish.x - fz * wish.y };
  }

  private tickSim = (now: number) => {
    this.simFrame = 0;
    const sim = this.sim;
    if (!sim || !this.world?.live) return;
    if (!this.canMove()) return this.stop();
    const yaw = this.world.heading ?? this.world.yaw;
    const wish = this.currentDrive();
    const beforeX = sim.x, beforeZ = sim.z;
    // Catch up on slow frames with small collision steps and at most one position update.
    const until = Math.min(now, this.lastTick + HOP_MS);
    for (let t = this.lastTick; t < until;) {
      const end = Math.min(until, t + 1000 / 60);
      this.advanceSim(sim, wish, yaw, (end - t) / 1000);
      t = end;
    }
    this.lastTick = Math.max(this.lastTick, now);
    const motion = this.motion(this.self);
    motion.position = toUnit(sim.x, sim.z);
    motion.moving = Math.hypot(sim.x - beforeX, sim.z - beforeZ) > .0005;
    motion.yaw = sim.yaw;
    const busy = wish.x || wish.y || this.queue.length || (sim.flying ? sim.y < FLIGHT_HEIGHT : !sim.grounded) || Math.hypot(sim.vx, sim.vz) > .08;
    if (busy) {
      if (motion.moving) this.throttledPublish();
      this.simFrame = window.requestAnimationFrame(this.tickSim);
    } else {
      sim.vx = sim.vz = 0;
      motion.moving = false;
      this.publishSim(false);
    }
    this.onSelf?.();
  };

  private stride = 1;
  private flight = false;

  setEffects(effects?: DrinkEffects) {
    this.stride = stride(effects);
    this.flight = canFly(effects);
    if (!this.flight && this.sim?.flying) this.sit();
    this.updateJumpButton();
  }

  private updateJumpButton() {
    const button = this.root.querySelector<HTMLButtonElement>("[data-move=jump]");
    if (!button) return;
    const label = this.flight && this.world?.live ? (this.sim?.flying ? "降落" : "起飞") : "跳跃";
    button.title = "空格" + label;
    if (button.lastChild?.nodeType === Node.TEXT_NODE) button.lastChild.textContent = label;
  }

  private advanceSim(sim: LocalPose, wish: Point, yaw: number, dt: number) {
    let dir: WorldPoint;
    let speed: number | undefined;
    const pace = WALK_SPEED * (this.stride + (sim.flying ? .45 : 0));
    if (wish.x || wish.y) {
      dir = this.worldDrive(wish, yaw);
      // Push the stick further, walk faster: half travel is half speed, full travel (and the keyboard) is the full pace.
      speed = pace * Math.min(1, Math.hypot(wish.x, wish.y));
    } else if (this.queue.length) {
      const next = this.queue[0];
      const dx = next.x - sim.x, dz = next.z - sim.z, d = Math.hypot(dx, dz);
      if (d < .09) {
        // Consume the remaining fraction without coasting past a corner or
        // oscillating around the final tap on slow displays.
        sim.x = next.x; sim.z = next.z;
        sim.vx = sim.vz = 0;
        this.queue.shift();
        if (!this.queue.length) this.goal = undefined;
        dir = { x: 0, z: 0 };
      } else {
        dir = { x: dx / d, z: dz / d };
        speed = Math.min(pace, d * 9);
      }
    } else dir = { x: 0, z: 0 };
    const next = step(sim, dir.x, dir.z, dt, speed, sim.flying);
    const moved = Math.hypot(next.x - sim.x, next.z - sim.z);
    if (moved > .0005 && (dir.x || dir.z)) sim.yaw = Math.atan2(dir.x, dir.z);
    Object.assign(sim, next);
  }

  private throttledPublish() {
    const now = performance.now();
    if (now - this.lastSent >= packetMs) this.publishSim(false);
    else if (this.pending === undefined) this.pending = window.setTimeout(() => { this.pending = undefined; this.publishSim(false); }, packetMs - (now - this.lastSent));
  }

  private publishSim(jump: boolean) {
    const sim = this.sim;
    if (!sim) return;
    window.clearTimeout(this.pending);
    this.pending = undefined;
    const origin = toUnit(sim.x, sim.z);
    if (!jump && this.lastPublished?.x === origin.x && this.lastPublished.y === origin.y &&
        !!this.lastPublished.flying === !!sim.flying) return;
    this.lastSent = performance.now();
    const pose: MovePose = { x: origin.x, y: origin.y, jump, seated: false };
    if (sim.flying) pose.flying = true;
    this.lastPublished = pose;
    this.sendMove(pose);
    const motion = this.motion(this.self);
    motion.flying = sim.flying;
    if (sim.flying) motion.jumpAt = undefined;
    if (jump) motion.jumpAt = this.lastSent;
  }

  // ---------------------------------------------------------------- flat fallback

  private standFlat(motion: Motion) {
    const stage = this.stage!.getBoundingClientRect();
    const body = this.bodies.get(this.self)!;
    const pawn = motion.pawn ??= this.mount(this.players.get(this.self)!, body);
    const { width, height } = pawn.getBoundingClientRect();
    this.area = { width: Math.max(1, stage.width - width), height: Math.max(1, stage.height - height - 20) };
    if (!motion.position) {
      body.classList.remove("inn-hop");
      const seat = body.getBoundingClientRect();
      motion.position = this.world?.seat() ?? {
        x: clamp((seat.left + (seat.width - width) / 2 - stage.left) / this.area.width),
        y: clamp((seat.top + (seat.height - height) / 2 - stage.top) / this.area.height),
      };
      this.markRoaming(true);
    }
  }

  private start() {
    if (this.frame || !this.available() || this.rules.seated) return;
    this.standFlat(this.motion(this.self));
    this.tick(performance.now());
  }

  private input(): Point {
    const v = this.stick?.vector;
    const { x, y } = v && (v.x || v.y) ? v : keyboard(new Set(this.pressed.values()));
    if (!this.world) return flatVelocity({ x, y }, this.area.width, this.area.height);
    const c = Math.cos(this.world.yaw), s = Math.sin(this.world.yaw);
    return { x: .42 * (x * c + y * s), y: .42 * (y * c - x * s) };
  }

  private tick = (now: number, jump = false) => {
    this.frame = 0;
    if (!this.available() || this.rules.seated) return this.stop();
    const motion = this.motion(this.self);
    const prev = motion.position!;
    const plan = motion.plan;
    const origin = plan ? along(plan, now) : prev;
    const done = plan && now >= plan.at + plan.target.ms;
    const v = this.input(), last = this.velocity;
    let changed = false;
    const airLeft = (motion.jumpAt ?? -Infinity) + HOP_MS - now;
    if (this.goal) {
      const distance = Math.hypot(this.goal.x - origin.x, this.goal.y - origin.y);
      if (!plan) {
        const ms = Math.max(1, Math.min(MAX_TRAVEL_MS, Math.round(distance * 1000 / .42)));
        const target = { ...this.goal, ms };
        motion.plan = { origin, target, at: now };
        changed = true;
      }
    } else if (!last || Math.hypot(v.x - last.x, v.y - last.y) > .006 ||
               (!v.x && !v.y && (last.x || last.y)) || done) {
      this.velocity = v;
      const ms = airLeft > 0 ? Math.max(1, Math.round(airLeft)) : MAX_TRAVEL_MS;
      const target = { x: origin.x + v.x * ms / 1000, y: origin.y + v.y * ms / 1000, ms };
      const next = { origin, target, at: now - (!plan && !jump && !done ? 45 : 0) };
      const end = along(next, now + ms);
      motion.plan = Math.hypot(end.x - origin.x, end.y - origin.y) > .0001 ? next : undefined;
      changed = !done || !!motion.plan;
    }
    motion.position = motion.plan ? along(motion.plan, now) : origin;
    if (jump || changed || prev.x !== motion.position.x || prev.y !== motion.position.y) this.paint(this.self, motion, true);
    if (jump) this.publish(true);
    else if (changed && this.pending === undefined) {
      const wait = packetMs - (performance.now() - this.lastSent);
      if (wait <= 0) this.publish();
      else this.pending = window.setTimeout(() => this.publish(), wait);
    }
    if (this.goal && done) {
      if (this.pending !== undefined) this.publish();
      return this.stop(false);
    }
    this.frame = window.requestAnimationFrame(this.tick);
  };

  private release(key: string) {
    if (!this.pressed.delete(key)) return;
    if (this.world?.live) return; // the sim loop notices on its own
    if (!this.pressed.size && !this.stick?.vector.x && !this.stick?.vector.y) this.stop();
  }

  private stop(send = true) {
    this.centerStick();
    this.pressed.clear();
    this.driveVector = { x: 0, y: 0 };
    this.cancelRoute();
    if (this.simFrame) window.cancelAnimationFrame(this.simFrame);
    this.simFrame = 0;
    const sim = this.sim;
    if (sim) {
      const motion = this.motion(this.self);
      const active = motion.moving || this.pending !== undefined || !sim.grounded;
      motion.moving = false;
      sim.vx = sim.vz = 0;
      // A background tab may not get another animation frame until much later.
      // Land immediately when interrupted, leaving ordinary key/stick releases
      // to finish their jump in the frame loop.
      if (send && sim.flying) sim.y = FLIGHT_HEIGHT;
      else if (send && !sim.grounded) {
        const top = underfoot(sim.x, sim.z);
        if (!top || top > sim.y) Object.assign(sim, settle(sim.x, sim.z));
        sim.y = underfoot(sim.x, sim.z);
        sim.vy = 0;
        sim.grounded = true;
        motion.position = toUnit(sim.x, sim.z);
        motion.jumpAt = undefined;
      }
      if (send && active) this.publishSim(false);
    }
    this.finish(send && !this.sim);
  }

  private finish(send = true) {
    this.goal = this.velocity = undefined;
    if (this.frame) window.cancelAnimationFrame(this.frame);
    this.frame = 0;
    const motion = this.motions.get(this.self);
    const moving = !!motion?.plan || this.pending !== undefined;
    if (motion) motion.plan = undefined;
    window.clearTimeout(this.pending);
    this.pending = undefined;
    if (send && moving && motion?.position) this.publish();
  }

  private publish(jump = false) {
    window.clearTimeout(this.pending);
    this.pending = undefined;
    this.lastSent = performance.now();
    const { position, plan } = this.motions.get(this.self) ?? {};
    const pose: MovePose = { x: position?.x ?? .5, y: position?.y ?? .5, jump, seated: !position };
    if (plan) {
      const ms = Math.round(plan.at + plan.target.ms - this.lastSent);
      if (ms > 0) pose.route = { ...plan.target, ms };
    }
    this.sendMove(pose);
  }

  private unmount(id: string, motion: Motion): void {
    motion.pawn?.remove();
    motion.pawn = undefined;
    window.clearTimeout(motion.idleTimer);
    this.bodies.get(id)?.classList.remove("inn-away", "inn-hop");
  }

  private markRoaming(active: boolean): void {
    this.updateJumpButton();
    if (!this.stage) return;
    for (const el of [this.stage, this.root.querySelector("[data-move=sit]"), this.root.querySelector(".inn-controls")]) {
      if (active) el?.setAttribute("data-roaming", "true");
      else el?.removeAttribute("data-roaming");
    }
  }

  private mount(player: PlayerPublic, body: HTMLElement): HTMLElement {
    const pawn = span("inn-pawn");
    pawn.classList.toggle("own", player.id === this.self);
    pawn.dataset.walker = player.id;
    pawn.setAttribute("aria-hidden", "true");
    const leap = span("inn-leap");
    const stride = span("inn-stride");
    const clone = body.cloneNode(true) as HTMLElement;
    clone.removeAttribute("data-body");
    clone.classList.remove("inn-away", "inn-hop");
    clone.querySelectorAll("[data-render-key]").forEach(el => el.removeAttribute("data-render-key"));
    stride.append(clone);
    leap.append(stride);
    const name = span("inn-walker-name");
    name.textContent = player.isAI ? `NPC · ${player.name}` : player.name;
    pawn.append(leap, name);
    this.layer?.append(pawn);
    return pawn;
  }

  private paint(id: string, motion: Motion, moving = false): void {
    const body = this.bodies.get(id);
    const player = this.players.get(id);
    if (!this.layer || !body || !player) return;
    let jumper = body;
    if (motion.position) {
      const pawn = motion.pawn ??= this.mount(player, body);
      body.classList.add("inn-away");
      jumper = pawn.querySelector<HTMLElement>(".inn-leap")!;
      const { x, y } = motion.position;
      pawn.style.setProperty("--walk-x", String(x));
      pawn.style.setProperty("--walk-y", String(y));
      pawn.style.zIndex = String(Math.round(y * 100));
      if (moving) {
        pawn.classList.add("running");
        window.clearTimeout(motion.idleTimer);
        motion.idleTimer = window.setTimeout(() => pawn.classList.remove("running"), id === this.self ? 100 : 220);
      }
    } else if (motion.pawn) {
      this.unmount(id, motion);
      if (id === this.self) this.markRoaming(false);
    }
    if (motion.jumpAt === undefined || jumper.dataset.hop === String(motion.jumpAt)) return;
    const elapsed = performance.now() - motion.jumpAt;
    if (elapsed >= HOP_MS) return;
    const hop = String(motion.jumpAt);
    jumper.dataset.hop = hop;
    jumper.classList.remove("inn-hop");
    const rect = jumper.getBoundingClientRect();
    const headroom = rect.top - this.stage!.getBoundingClientRect().top;
    const rise = Math.min(rect.height * .86, Math.max(rect.height * .28, headroom + rect.height * .1));
    jumper.style.setProperty("--hop-rise", `-${rise}px`);
    jumper.style.setProperty("--hop-delay", `-${Math.max(0, elapsed)}ms`);
    jumper.classList.add("inn-hop");
    window.setTimeout(() => {
      if (jumper.dataset.hop !== hop) return;
      delete jumper.dataset.hop;
      jumper.classList.remove("inn-hop");
      jumper.style.removeProperty("--hop-rise");
      jumper.style.removeProperty("--hop-delay");
    }, HOP_MS - elapsed + 20);
  }
}
