import type { PlayerPublic } from "../shared/game";
import type { MovePose, TableMove } from "../shared/tavern";
import { along, inBounds, MAX_TRAVEL_MS, type Point, type WalkPlan } from "../shared/walkPlan";
import { DASH_COOLDOWN, DASH_MS, HOP_MS, groundRoute, padCenter } from "../shared/parkour";
import "./tavernMotion.css";

export { inBounds };

type Motion = {
  position?: Point;
  plan?: WalkPlan;
  pawn?: HTMLElement;
  jumpAt?: number;
  dashAt?: number;
  idleTimer?: number;
};
const keys: Record<string, string> = {
  ShiftLeft:"dash", ShiftRight:"dash",
  KeyA: "left", KeyD: "right", KeyW: "up", KeyS: "down", Space: "jump", KeyR: "sit",
  ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down",
};
const directions = new Set(["up", "down", "left", "right"]);
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const hopMs = HOP_MS;
export interface StageView {
  yaw: number;
  seat(): Point;
}

// The thumb moves continuously, including between the eight compass directions.
export function stickVector(x:number, y:number, radius:number):Point {
  const d = Math.hypot(x,y);
  if (radius <= 0 || d <= radius * .09) return {x:0,y:0};
  const speed = clamp((d/radius - .09) / .91);
  return { x: speed*x/d, y: speed*y/d };
}

function keyboard(held:Set<string>) {
  return stickVector(Number(held.has("right")) - Number(held.has("left")),
    Number(held.has("down")) - Number(held.has("up")), 1);
}
const packetMs = 1000 / 6;
const editor = "input,textarea,select,[contenteditable=true]";
const overlay = "dialog[open],.modal-overlay,.role-reveal-overlay,.game-result-overlay,.mission-result-overlay";

// Positions refer to the usable walking area, so even a phone with a different
// aspect ratio can display the entire character. Normalize diagonals in pixels.
export function walk(position: Point, held: Set<string>, width: number, height: number, dt: number): Point {
  const {x,y} = flatVelocity(keyboard(held),width,height);
  const step = Math.min(.05, Math.max(0,dt));
  return { x:clamp(position.x+x*step), y:clamp(position.y+y*step) };
}

function flatVelocity(v:Point,width:number,height:number):Point {
  if (width<=0 || height<=0) return {x:0,y:0};
  const speed = Math.min(width,height)*.74;
  return {x:v.x*speed/width, y:v.y*speed/height};
}

function span(className: string): HTMLElement {
  const el = document.createElement("span");
  el.className = className;
  return el;
}

export class TavernMotion {
  private self = "";
  private stage: HTMLElement | null = null;
  private layer: HTMLElement | null = null;
  private players = new Map<string, PlayerPublic>();
  private bodies = new Map<string, HTMLElement>();
  private motions = new Map<string, Motion>();
  private pressed = new Map<string, string>();
  private frame = 0;
  private remoteFrame = 0;
  private stick?: { id:number; el:HTMLElement; cx:number; cy:number; radius:number; vector:Point };
  private velocity?: Point;
  private lastSent = -Infinity;
  private pending?: number;
  world?: StageView;
  private goal?: Point;
  private assist = false;
  private dashGoal?:Point;
  private get dashing() { return !!this.dashGoal; }
  private recharge = -Infinity;
  private lastHeading?:Point;
  private cooldownTimer?:number;

  pose(id: string) {
    return this.motions.get(id);
  }

  sit() {
    if (this.available()) this.press("seat", "sit");
  }

  get destination() {
    return this.goal;
  }

  jumpTo(i:number) {
    if (!this.available() || !this.world || this.dashing) return;
    this.stop(false);
    this.goal = padCenter(i);
    this.assist = true;
    this.start();
  }

  walkTo(point: Point) {
    if (!this.available() || !this.world || this.dashing) return;
    this.stop(false);
    this.goal = inBounds(point.x,point.y);
    this.start();
  }

  private area = { width: 0, height: 0 };

  constructor(private root: HTMLElement, private sendMove: (pose: MovePose) => void) {
    // Delegate once: morphdom may replace the controls during a keypress.
    window.addEventListener("keydown", event => {
      const action = keys[event.code];
      if (!action || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(editor) || (event.code === "Space" && target?.closest("button,[role=button],summary,a"))) return;
      if (!this.available()) return;
      event.preventDefault();
      // Once walking begins, Space must jump rather than re-activate the
      // previously focused vote / proposal button.
      if (directions.has(action)) target?.closest<HTMLElement>("button,[role=button],summary,a")?.blur();
      if (!event.repeat) this.press(event.code, action);
    });
    window.addEventListener("keyup", event => this.release(event.code));
    window.addEventListener("pointerdown", event => {
      if (event.button !== 0 || !(event.target instanceof Element)) return;
      const stick = event.target.closest<HTMLElement>("[data-stick]");
      const button = this.control(event.target);
      if ((!button && (!stick || !this.root.contains(stick))) || !this.available()) return;
      event.preventDefault();
      if (button) {
        this.press(String(event.pointerId), button.dataset.move!);
      } else if (stick && !this.stick) {
        if (this.goal) this.stop();
        const rect = stick.getBoundingClientRect();
        stick.setPointerCapture(event.pointerId);
        this.stick = { id:event.pointerId, el:stick, cx:rect.left+rect.width/2, cy:rect.top+rect.height/2,
          radius:Math.min(rect.width,rect.height)*.345, vector:{x:0,y:0} };
        stick.dataset.active = "";
        this.steer(event);
      }
    });
    window.addEventListener("pointermove", event => this.steer(event));
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
      window.addEventListener(type, event => {
        if (this.stick?.id !== event.pointerId) return;
        this.centerStick();
        if (!this.pressed.size && !this.dashing) this.stop();
      });
    }
    window.addEventListener("click", event => {
      const action = this.control(event.target)?.dataset.move;
      if (event.detail !== 0 || !action || !this.available()) return;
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

  private steer(event:PointerEvent) {
    const thumb = this.stick;
    if (!thumb || thumb.id !== event.pointerId) return;
    const dx = event.clientX-thumb.cx, dy = event.clientY-thumb.cy;
    const scale = Math.min(1, thumb.radius / (Math.hypot(dx,dy) || 1));
    thumb.el.style.setProperty("--stick-x", dx*scale+"px");
    thumb.el.style.setProperty("--stick-y", dy*scale+"px");
    thumb.vector = stickVector(dx, dy, thumb.radius);
    if (thumb.vector.x || thumb.vector.y) this.start();
    else if (!this.pressed.size && !this.dashing) this.finish();
  }

  private centerStick() {
    if (!this.stick) return;
    const {el, id} = this.stick;
    this.stick = undefined;
    delete el.dataset.active;
    el.style.removeProperty("--stick-x");
    el.style.removeProperty("--stick-y");
    if (el.hasPointerCapture(id)) el.releasePointerCapture(id);
  }

  private control(target: EventTarget | null) {
    const button = target instanceof Element && target.closest<HTMLElement>("[data-move]:not(:disabled)");
    return button && this.root.contains(button) ? button : null;
  }

  private available(): boolean {
    return !!this.stage?.offsetWidth && !!this.layer && this.players.has(this.self) && this.bodies.has(this.self) &&
      !document.hidden && !document.querySelector(overlay);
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
    this.showCooldown();
    if ((this.frame || this.stick) && (!this.available() || this.stick?.el.isConnected === false)) this.stop();
  }

  reset(): void {
    window.clearTimeout(this.pending);
    this.pending = undefined;
    this.stop(false);
    if (this.remoteFrame) window.cancelAnimationFrame(this.remoteFrame);
    this.remoteFrame = 0;
    this.markRoaming(false);
    for (const [id, motion] of this.motions) this.unmount(id, motion);
    this.motions.clear();
    this.players.clear();
    this.bodies.clear();
    this.lastSent = this.recharge = -Infinity;
    this.lastHeading = undefined;
    window.clearTimeout(this.cooldownTimer);
    this.showCooldown();
    this.self = "";
    this.stage = this.layer = null;
    this.world = undefined;
  }

  receive(pose: TableMove): void {
    if (pose.playerId === this.self) return;
    // The server may replay a walker's position just before the first snapshot.
    const motion = this.motion(pose.playerId);
    motion.position = pose.seated ? undefined : { x: pose.x, y: pose.y };
    motion.plan = motion.position && pose.route ? { origin:motion.position, target:pose.route, at:performance.now() } : undefined;
    if (motion.plan && !this.remoteFrame) this.remoteFrame = window.requestAnimationFrame(this.advancePeers);
    if (pose.dash) motion.dashAt=performance.now();
    if (pose.seated) motion.dashAt=undefined;
    if (pose.jump) motion.jumpAt = performance.now();
    else if (pose.seated) motion.jumpAt = undefined;
    this.paint(pose.playerId, motion, !pose.seated);
  }

  private advancePeers = (now:number) => {
    this.remoteFrame = 0;
    for (const [id, motion] of this.motions) {
      if (id === this.self || !motion.plan) continue;
      motion.position = along(motion.plan,now);
      this.paint(id,motion,true);
      if (now >= motion.plan.at + motion.plan.target.ms) motion.plan = undefined;
      else if (!this.remoteFrame) this.remoteFrame = window.requestAnimationFrame(this.advancePeers);
    }
  };

  private motion(id: string): Motion {
    let motion = this.motions.get(id);
    if (!motion) this.motions.set(id, motion = {});
    return motion;
  }

  private showCooldown() {
    const button=this.root.querySelector<HTMLElement>("[data-move=dash]");
    if (!button) return;
    const remaining = this.recharge-performance.now();
    if (remaining>0) {
      if (!button.hasAttribute("aria-disabled")) {
        button.style.setProperty("--recharge",remaining+"ms");
        button.setAttribute("aria-disabled","true");
      }
    } else {
      button.removeAttribute("aria-disabled");
      button.style.removeProperty("--recharge");
    }
  }

  private press(key:string, action:string) {
    const motion=this.motion(this.self), now=performance.now();
    if (action==="sit") {
      this.stop(false);
      if (!motion.position) return;
      motion.position=this.lastHeading=undefined;
      motion.jumpAt=motion.dashAt=undefined;
      this.paint(this.self,motion);
      this.publish();
    } else if (action==="jump") {
      if (now-(motion.jumpAt??-Infinity)<hopMs) return;
      motion.jumpAt=now;
      this.paint(this.self,motion);
      // A grounded dash stops at the rim. Jumping before impact clears it
      // and restores only the distance remaining in this same dash.
      if (this.dashGoal && motion.position && motion.dashAt!==undefined) {
        const ms=Math.round(DASH_MS-(now-motion.dashAt));
        if (ms>0) motion.plan={origin:motion.position,target:{...this.dashGoal,ms,circle:!!this.world},at:now};
      }
      // A held direction may have hit the edge of a platform. Resume on takeoff.
      if (!this.dashing && this.frame && !this.goal) {
        this.velocity=undefined;
        motion.plan=undefined;
        window.cancelAnimationFrame(this.frame);
        this.tick(now,true);
      } else this.publish(true);
    } else if (action==="dash") {
      if (now<this.recharge) return;
      this.stand(motion);
      const origin=motion.position!;
      const aimed=this.input();
      const heading=Math.hypot(aimed.x,aimed.y) ? aimed : this.goal ?
        {x:this.goal.x-origin.x,y:this.goal.y-origin.y} : this.lastHeading ?? {x:.5-origin.x,y:.5-origin.y};
      const length=Math.hypot(heading.x,heading.y);
      const direction=length ? {x:heading.x/length,y:heading.y/length} : {x:0,y:-1};
      this.lastHeading=direction;
      const target={x:origin.x+.216*direction.x,y:origin.y+.216*direction.y,ms:DASH_MS,circle:!!this.world};
      const path=now-(motion.jumpAt??-Infinity)<hopMs ? target : groundRoute(origin,target);
      this.goal=this.velocity=undefined;
      this.assist=false;
      this.dashGoal=target;
      motion.dashAt=now;
      this.recharge=now+DASH_COOLDOWN;
      this.showCooldown();
      window.clearTimeout(this.cooldownTimer);
      this.cooldownTimer=window.setTimeout(()=>this.showCooldown(),DASH_COOLDOWN+10);
      motion.plan={origin,target:path,at:now};
      this.paint(this.self,motion,true);
      this.publish(false,true);
      if (!this.frame) this.frame=window.requestAnimationFrame(this.tick);
    } else if (directions.has(action)) {
      if (this.goal) this.stop(false);
      this.pressed.set(key,action);
      this.start();
    }
  }

  private stand(motion:Motion) {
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
    if (this.frame || !this.available()) return;
    this.stand(this.motion(this.self));
    this.tick(performance.now());
  }

  private input():Point {
    const v = this.stick?.vector;
    const {x,y} = v && (v.x || v.y) ? v : keyboard(new Set(this.pressed.values()));
    if (!this.world) return flatVelocity({x,y},this.area.width,this.area.height);
    const c = Math.cos(this.world.yaw), s = Math.sin(this.world.yaw);
    return { x:.42*(x*c+y*s), y:.42*(y*c-x*s) };
  }

  private tick = (now:number, jump=false) => {
    if (!this.available()) return this.stop();
    const motion=this.motion(this.self);
    const prev=motion.position!;
    let plan=motion.plan;
    const origin=plan ? along(plan,now) : prev;
    const done=plan && now>=plan.at+plan.target.ms;
    const v=this.input(), last=this.velocity;
    if (this.dashing) {
      motion.position=origin;
      this.paint(this.self,motion,true);
      if (!done) {
        this.frame=window.requestAnimationFrame(this.tick);
        return;
      }
      this.dashGoal=undefined;
      motion.plan=plan=undefined;
      if (!v.x && !v.y) return this.finish(false);
    }

    let changed=false;
    const airLeft=(motion.jumpAt??-Infinity)+hopMs-now;
    if (this.goal) {
      const distance=Math.hypot(this.goal.x-origin.x,this.goal.y-origin.y);
      // Direct taps assist with the final jump. The thumb and keys always
      // remain manual, including jumps launched while holding into a ledge.
      if (this.assist && distance<=.215 && airLeft<=0) {
        motion.jumpAt=now;
        jump=true;
        this.assist=false;
      }
      if (!plan) {
        const ms=Math.max(1,Math.min(MAX_TRAVEL_MS,Math.round(distance*1000/.42)));
        const target={...this.goal,ms,circle:true};
        const path=this.assist || airLeft>0 || jump ? target : groundRoute(origin,target);
        motion.plan={origin,target:path,at:now};
        this.lastHeading={x:this.goal.x-origin.x,y:this.goal.y-origin.y};
        changed=true;
      }
    } else if (!last || Math.hypot(v.x-last.x,v.y-last.y)>.006 ||
               (!v.x && !v.y && (last.x || last.y)) || done) {
      this.velocity=v;
      if (v.x || v.y) this.lastHeading=v;
      const ms=airLeft>0 ? Math.max(1,Math.round(airLeft)) : MAX_TRAVEL_MS;
      const target={x:origin.x+v.x*ms/1000,y:origin.y+v.y*ms/1000,ms,circle:!!this.world};
      const path=airLeft>0 ? target : groundRoute(origin,target);
      const next={origin,target:path,at:now-(!plan && !jump && !done ? 45 : 0)};
      const end=along(next,now+ms);
      motion.plan=Math.hypot(end.x-origin.x,end.y-origin.y)>.0001 ? next : undefined;
      changed=!done || !!motion.plan;
    }
    motion.position=motion.plan ? along(motion.plan,now) : origin;
    if (jump || changed || prev.x!==motion.position.x || prev.y!==motion.position.y) this.paint(this.self,motion,true);
    if (jump) this.publish(true);
    else if (changed && this.pending===undefined) {
      const wait=packetMs-(performance.now()-this.lastSent);
      if (wait<=0) this.publish();
      else this.pending=window.setTimeout(()=>this.publish(),wait);
    }
    if (this.goal && done) {
      if (this.pending!==undefined) this.publish();
      return this.stop(false);
    }
    this.frame=window.requestAnimationFrame(this.tick);
  };

  private release(key:string) {
    if (this.pressed.delete(key) && !this.dashing && !this.pressed.size && !this.stick?.vector.x && !this.stick?.vector.y) this.stop();
  }

  private stop(send = true) {
    this.centerStick();
    this.pressed.clear();
    this.finish(send);
  }

  private finish(send = true) {
    this.dashGoal=undefined;
    this.assist=false;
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

  private publish(jump = false, dash = false) {
    window.clearTimeout(this.pending);
    this.pending = undefined;
    this.lastSent = performance.now();
    const {position,plan} = this.motions.get(this.self) ?? {};
    const pose:MovePose = {x:position?.x ?? .5,y:position?.y ?? .5,jump,seated:!position};
    if (plan) {
      const ms = Math.round(plan.at + plan.target.ms - this.lastSent);
      if (ms > 0) pose.route = {...plan.target, ms};
    }
    if (dash && pose.route) pose.dash=true;
    this.sendMove(pose);
  }

  private unmount(id: string, motion: Motion): void {
    motion.pawn?.remove();
    motion.pawn = undefined;
    window.clearTimeout(motion.idleTimer);
    this.bodies.get(id)?.classList.remove("inn-away", "inn-hop");
  }

  private markRoaming(active: boolean): void {
    if (!this.stage) return;
    for (const el of [this.stage, this.root.querySelector("[data-move=sit]")]) {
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
    name.textContent = player.name;
    pawn.append(leap, name);
    this.layer!.append(pawn);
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
      if (motion.dashAt!==undefined && pawn.dataset.dash!==String(motion.dashAt) && performance.now()-motion.dashAt<DASH_MS) {
        const token=pawn.dataset.dash=String(motion.dashAt);
        window.setTimeout(()=>{if (pawn.dataset.dash===token) delete pawn.dataset.dash;},DASH_MS);
      }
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
    if (elapsed >= hopMs) return;
    const hop = String(motion.jumpAt);
    jumper.dataset.hop = hop;
    jumper.classList.remove("inn-hop");
    // Give top-row characters a smaller bounce so they don't disappear
    // behind the header. The same arc resumes if they stand up mid-jump.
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
    }, hopMs - elapsed + 20);
  }
}
