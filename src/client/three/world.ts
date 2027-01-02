import * as T from "three";
import { FACTION_NAMES, type PlayerPublic, type PrivatePlayerState, type PublicRoomState } from "../../shared/game";
import { AVATARS, type Avatar, type TableGesture } from "../../shared/tavern";
import { ROOM, SPOTS, TABLE, mustSit, near, seatSpot, settle, toWorld } from "../../shared/floorPlan";
import { WALK_SPEED, HOP_MS, JUMP_HEIGHT, underfoot } from "../../shared/parkour";
import { brew, MEASURES, POURS, SIPS } from "../../shared/drinks";
import { SCENE_COOLDOWN_MS, SIP_COOLDOWN_MS, type CupState, type SceneEcho, type SceneOp } from "../../shared/saloon";
import type { Flame } from "../../shared/night";
import type { TavernAction, TavernSound } from "../tavernSound";
import type { TavernMotion } from "../tavernMotion";
import { Actor, costume, type TablePose } from "./actor";
import { disposeAssets } from "./batch";
import { Die } from "./die";
import { nightReflections } from "./moonlight";
import { tumbler } from "./cellar";
import { View } from "./camera";
import { makeHall, type HallParts } from "./room";
import "./world.css";

const pi = Math.PI;
const { clamp, lerp } = T.MathUtils;
const point = new T.Vector3();

/** Wires the world's interactions to the socket layer. */
export interface WorldHooks {
  act(action: "peek" | "bow" | "rise" | "lower"): void;
  scene(op: SceneOp): void;
  draw(): void;
  fire(targetId: string): void;
  toast(message: string): void;
}

export interface BindInput {
  host: HTMLElement;
  stage: HTMLElement | null;
  me: string;
  players: PlayerPublic[];
  state?: PublicRoomState;
  priv?: PrivatePlayerState | null;
}

type Guest = {
  actor: Actor;
  avatar: Avatar;
  shadow: T.Mesh;
  die: Die;
  yaw: number;
  speed: number;
  angle: number;
  seated: boolean;
  step: number;
  lift: number;
  airborne?: number;
  x: number;
  z: number;
  y: number;
  card: T.Group;
  cardFace: T.MeshStandardMaterial;
};

const FLAME_HEX: Record<Flame, number> = { red: 0xd8452f, blue: 0x4b9fe0, gold: 0xe9b949 };
const LIFT_MS = 340;

/** Everything the world draws for one player's glass, and the little show after a sip. */
type Glass = {
  root: T.Group;
  liquid: T.Mesh;
  mesh: T.MeshStandardMaterial;
  recipe?: readonly number[];
  sippedAt: number;
};

export class World {
  private gpu: T.WebGLRenderer;
  private scene = new T.Scene();
  private hall: HallParts;
  private shade: T.Mesh;
  private wardrobe = new Map<Avatar, ReturnType<typeof costume>>();
  private guests = new Map<string, Guest>();
  private chairs: T.Group[] = [];
  private view: View;
  private me = "";
  private state?: PublicRoomState;
  private priv?: PrivatePlayerState | null;
  private frame = 0;
  private last = 0;
  private sampleFrames = 0;
  private sampleDuration = 0;
  private maxRatio = 1;
  private width = 0;
  private height = 0;
  private reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  private coarse = matchMedia("(pointer: coarse)").matches;
  private disposed = false;
  private host?: HTMLElement;
  private stage?: HTMLElement;
  private center?: HTMLElement;
  private seats: HTMLElement[] = [];
  private previousPhase = "";

  // Ritual, revolver and props
  private flames = new Map<string, T.Mesh>();
  private gun: T.Group;
  private glasses = new Map<string, Glass>();
  private fx: { mesh: T.Mesh; until: number; from: T.Vector3; to: T.Vector3; start: number }[] = [];
  private flashes: { light: T.PointLight; until: number; power: number }[] = [];
  private shot?: { start: number; kind: "hit" | "miss"; targetId?: string };
  private shotShooter?: string;
  private shownResult = "";
  private crosshair?: HTMLElement;
  private prompt?: HTMLElement;
  private cups: Record<string, CupState> = {};
  private sceneSnapshot?: PublicRoomState["scene"];
  private byBar = false;
  private headingToBar = false;
  private barButton?: HTMLButtonElement;
  private putButton?: HTMLButtonElement;
  private mixedRecipe?: number[];
  private mixedColor = 0xffffff;
  private disc: T.Mesh;
  private restSpot = new Map<Guest, T.Vector3>();
  private stageRect?: DOMRect;
  hooks?: WorldHooks;

  constructor(private motionRef: TavernMotion, private fallback: () => void, canvas: HTMLCanvasElement, private sound: TavernSound) {
    const context = canvas.getContext("webgl2");
    if (!context) throw Error("WebGL2 unavailable");
    this.gpu = new T.WebGLRenderer({ canvas, context, alpha: false, antialias: true });
    canvas.addEventListener("webglcontextlost", () => { if (!this.disposed) this.fallback(); });
    const shadows = !this.coarse && !this.reduced;
    this.gpu.shadowMap.enabled = shadows;
    this.gpu.shadowMap.type = T.PCFShadowMap;
    this.gpu.outputColorSpace = T.SRGBColorSpace;
    this.gpu.toneMapping = T.ACESFilmicToneMapping;
    this.gpu.toneMappingExposure = 1.04;
    if (context.getExtension("EXT_color_buffer_float") || context.getExtension("EXT_color_buffer_half_float")) {
      this.scene.environment = nightReflections();
      this.scene.environmentIntensity = .45;
    }
    this.scene.background = new T.Color(0x0b1825);
    this.scene.fog = new T.FogExp2(0x172f43, .038);
    this.hall = makeHall(shadows);
    this.scene.add(this.hall.root);
    this.shade = contactShade();
    this.disc = this.makeFloorMarker();
    this.gun = this.makeGun();
    this.scene.add(this.gun, this.disc);
    this.gun.visible = false;
    this.view = new View();
    this.view.onFloor = (x, z) => {
      if (this.view.roomView) this.view.setMode("seat");
      this.walkTo(x, z);
    };
    this.view.onAimDrag = (dx, dy) => { if (this.view.mode === "aim") this.view.nudgeAim(-dx * 2.1, -dy * 1.6); };
    this.bindKeys();
    this.frame = requestAnimationFrame(this.paint);
  }

  // ------------------------------------------------------------------ props

  private makeGun() {
    const group = new T.Group();
    const steel = new T.MeshStandardMaterial({ color: 0x3a3d46, roughness: .3, metalness: .8 });
    const grip = new T.MeshStandardMaterial({ color: 0x5a321c, roughness: .7 });
    const brass = new T.MeshStandardMaterial({ color: 0xc8953f, roughness: .35, metalness: .7 });
    const box = new T.BoxGeometry(1, 1, 1), cyl = new T.CylinderGeometry(1, 1, 1, 14);
    const add = (shape: T.BufferGeometry, mat: T.Material, x: number, y: number, z: number, sx: number, sy: number, sz: number, rx = 0, rz = 0) => {
      const mesh = new T.Mesh(shape, mat); mesh.position.set(x, y, z); mesh.scale.set(sx, sy, sz); mesh.rotation.set(rx, 0, rz); mesh.castShadow = true; group.add(mesh); return mesh;
    };
    add(cyl, steel, 0, .035, .22, .022, .46, .022, pi / 2);          // barrel
    add(cyl, steel, 0, .02, .03, .062, .1, .062, pi / 2);           // cylinder
    add(box, steel, 0, .03, -.04, .07, .1, .2);                      // frame
    add(box, grip, 0, -.07, -.13, .06, .2, .09, -.35);              // grip
    add(box, brass, 0, -.012, -.045, .025, .028, .03);              // trigger guard
    add(box, brass, 0, .085, -.02, .03, .035, .05);                  // hammer
    add(cyl, steel, 0, .09, .24, .012, .02, .012);                   // front sight
    return group;
  }

  private makeFloorMarker() {
    const mesh = new T.Mesh(new T.RingGeometry(.14, .2, 28), new T.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: .55, side: T.DoubleSide, depthWrite: false }));
    mesh.rotation.x = -pi / 2;
    mesh.visible = false;
    return mesh;
  }

  private mkCard() {
    const root = new T.Group();
    const back = new T.MeshBasicMaterial({ color: 0x6e1f2a });
    const face = new T.MeshStandardMaterial({ color: 0xead9b4, roughness: .75, emissive: 0x3a2a12, emissiveIntensity: .18 });
    const plane = new T.PlaneGeometry(.5, .72);
    const front = new T.Mesh(plane, face); front.position.z = .002;
    const rear = new T.Mesh(plane, back); rear.rotation.y = pi;
    root.add(front, rear);
    // A gilded diamond on the back so the card reads as an object, not a sprite.
    const rim = new T.Mesh(new T.RingGeometry(.3, .34, 4), new T.MeshBasicMaterial({ color: 0xc99b4e }));
    rim.rotation.z = pi / 4; rim.position.z = .003; rear.add(rim);
    const pip = new T.Mesh(new T.CircleGeometry(.06, 16), new T.MeshBasicMaterial({ color: 0xc99b4e }));
    pip.position.z = .004; rear.add(pip);
    return { root, face };
  }

  private makeGlass(): Glass {
    const { root, liquid, mesh } = tumbler();
    root.visible = false;
    this.scene.add(root);
    return { root, liquid, mesh, sippedAt: -Infinity };
  }

  private glassOf(id: string): Glass {
    let glass = this.glasses.get(id);
    if (!glass) { glass = this.makeGlass(); this.glasses.set(id, glass); }
    return glass;
  }

  /** Applies one echo from the room. */
  echo(echo: SceneEcho) {
    const now = performance.now();
    const mixing = echo.playerId === this.me && this.view.mode === "mix";
    if (echo.k === "cup") {
      const last = echo.cup?.mix.at(-1);
      if (mixing && last !== undefined) this.startPour(last, now);
      if (echo.cup) this.cups[echo.playerId] = echo.cup;
      else delete this.cups[echo.playerId];
      const glass = this.glasses.get(echo.playerId);
      if (glass) glass.sippedAt = -Infinity;
      return;
    }
    if (echo.k === "pour") {
      const partial = this.cups[echo.playerId]?.mix ?? [];
      this.cups[echo.playerId] = { mix: [...partial, echo.pour].slice(-MEASURES), left: 0 };
      if (mixing) this.startPour(echo.pour, now);
      return;
    }
    if (echo.k === "sip") {
      if (!echo.left) delete this.cups[echo.playerId];
      else this.cups[echo.playerId] = { mix: echo.mix ?? this.cups[echo.playerId]?.mix ?? [], left: echo.left };
      const glass = this.glassOf(echo.playerId);
      glass.sippedAt = now;
      if (echo.playerId === this.me) {
        const kind = echo.kick;
        const lines: Record<string, string> = {
          glow: "杯底亮了一下。", smoke: "一股烟从杯口冒出来。", bubbles: "气泡从鼻尖往上冒。", blush: "脸有点热。",
          hiccup: "嗝——", sparkle: "眼前金星乱转。", frost: "牙根一凉。", flame: "喉咙里像吞了团火。",
          sober: "突然清醒得像没喝过。", none: "……还行。",
        };
        if (echo.left === 0) {
          const drink = brew(echo.mix ?? []);
          this.hooks?.toast(`${drink.named ? `「${drink.name}」` : "这杯"}喝完了。${lines[kind] ?? ""}`);
        }
      }
      this.spawnKick(echo.playerId, echo.color, echo.kick, now);
      return;
    }
  }

  private spawnKick(id: string, color: number, kick: string, now: number) {
    const guest = this.guests.get(id);
    const at = guest ? guest.actor.root.position.clone().add(new T.Vector3(0, 1.35, 0)) : new T.Vector3(SPOTS.mix.x, 1.6, SPOTS.mix.z);
    if (kick === "smoke") for (let i = 0; i < 9; i++) this.addFx(new T.SphereGeometry(.11 + i * .02, 7, 5), 0xdddddd, at.clone().add(new T.Vector3((Math.random() - .5) * .2, i * .08, (Math.random() - .5) * .2)), at.clone().add(new T.Vector3((Math.random() - .5) * .6, .9 + Math.random() * .4, (Math.random() - .5) * .6)), now + i * 70, 1500 + i * 90, { opacity: .32, basic: true });
    if (kick === "bubbles") for (let i = 0; i < 8; i++) this.addFx(new T.SphereGeometry(.035 + Math.random() * .03, 8, 6), 0xbfe9ff, at.clone().add(new T.Vector3((Math.random() - .5) * .3, 0, (Math.random() - .5) * .3)), at.clone().add(new T.Vector3((Math.random() - .5) * .5, .7 + Math.random() * .5, (Math.random() - .5) * .5)), now + i * 90, 1400, { opacity: .75, basic: true });
    if (kick === "sparkle") for (let i = 0; i < 10; i++) this.addFx(new T.OctahedronGeometry(.03), 0xffd75a, at.clone().add(new T.Vector3((Math.random() - .5) * .5, Math.random() * .3, (Math.random() - .5) * .5)), at.clone().add(new T.Vector3((Math.random() - .5) * .8, .4 + Math.random() * .5, (Math.random() - .5) * .8)), now + i * 60, 1300, { opacity: 1, basic: true });
    if (kick === "flame") this.addFx(new T.ConeGeometry(.07, .26, 7), 0xff7a24, at, at.clone().add(new T.Vector3(0, .22, 0)), now, 320, { opacity: .9, basic: true });
    if (kick === "frost") for (let i = 0; i < 6; i++) this.addFx(new T.OctahedronGeometry(.035), 0xbfe6ff, at.clone().add(new T.Vector3((Math.random() - .5) * .35, Math.random() * .2, (Math.random() - .5) * .35)), at.clone().add(new T.Vector3((Math.random() - .5) * .6, -.15 + Math.random() * .3, (Math.random() - .5) * .6)), now + i * 40, 1100, { opacity: .85, basic: true });
    if (kick === "glow") {
      const light = new T.PointLight(color, 5, 3.2, 2);
      light.position.copy(at).add(new T.Vector3(0, -.2, 0));
      this.scene.add(light);
      this.flashes.push({ light, until: now + 2600, power: 5 });
    }
    if (kick === "hiccup" || kick === "blush" || kick === "sober") {
      const c = kick === "blush" ? 0xff8a80 : kick === "hiccup" ? 0xfff0c0 : 0x9fd8ff;
      const light = new T.PointLight(c, kick === "blush" ? 2.4 : 3.4, 2.4, 2);
      light.position.copy(at);
      this.scene.add(light);
      this.flashes.push({ light, until: now + 1400, power: light.intensity });
    }
  }

  private addFx(shape: T.BufferGeometry, color: number, from: T.Vector3, to: T.Vector3, now: number, life: number, opts: { opacity?: number; basic?: boolean } = {}) {
    const mat = opts.basic
      ? new T.MeshBasicMaterial({ color, transparent: true, opacity: opts.opacity ?? 1, depthWrite: false })
      : new T.MeshStandardMaterial({ color, roughness: .2, transparent: true, opacity: opts.opacity ?? 1, depthWrite: false });
    const mesh = new T.Mesh(shape, mat);
    mesh.position.copy(from);
    this.scene.add(mesh);
    this.fx.push({ mesh, until: now + life, from: from.clone(), to: to.clone(), start: now });
  }

  // ------------------------------------------------------------------ binding

  // Before joining, orbit the unoccupied table without a simulated player or network events.
  private foyerAngle = -.49;
  get inFoyer() { return !this.state && this.host?.parentElement?.classList.contains("tavern-foyer"); }
  bindFoyer(host: HTMLElement) {
    host.parentElement!.dataset.world = "3d";
    if (this.host === host) return;
    this.host = this.stage = host;
    if (!this.chairs.length) this.buildChairs(7);
    host.replaceChildren(this.gpu.domElement);
    let startX = 0, startAngle = 0;
    host.onpointerdown = event => {
      if (!event.isPrimary) return;
      host.setPointerCapture(event.pointerId);
      startX = event.clientX;
      startAngle = this.foyerAngle;
    };
    host.onpointermove = event => {
      if (host.hasPointerCapture(event.pointerId)) this.foyerAngle = startAngle - (event.clientX - startX) * 3.5 / this.width;
    };
    this.draw(performance.now());
  }

  bind(input: BindInput | HTMLElement, stage?: HTMLElement | null, me?: string, players?: PlayerPublic[]) {
    const data: BindInput = input instanceof HTMLElement ? { host: input, stage: stage ?? null, me: me ?? "", players: players ?? [] } : input;
    const host = data.host, element = data.stage, myId = data.me, roster = data.players;
    this.host = host;
    const room = host.parentElement!;
    this.me = myId;
    this.state = data.state;
    this.priv = data.priv;
    // A local rerender can reuse an older public frame after a lighter scene event.
    if (data.state && data.state.scene !== this.sceneSnapshot) {
      this.sceneSnapshot = data.state.scene;
      this.cups = { ...data.state.scene?.cups };
    }
    if (!element || !element.offsetWidth) {
      room.removeAttribute("data-world");
      this.cancelHold();
      this.mixPress = undefined;
      this.stage = undefined;
      this.view.dispose();
      return;
    }
    this.stage = element;
    this.center = element.querySelector<HTMLElement>(".inn-center") ?? undefined;
    if (host.firstChild !== this.gpu.domElement) host.replaceChildren(this.gpu.domElement);
    this.seats = Array.from(element.querySelectorAll<HTMLElement>(".inn-seat"));
    if (!this.prompt || !element.contains(this.prompt)) {
      this.prompt = document.createElement("button");
      this.prompt.className = "inn-use";
      this.prompt.setAttribute("type", "button");
      this.prompt.addEventListener("click", () => {
        if (this.view.mode === "aim") this.fire();
        else this.use();
      });
      element.appendChild(this.prompt);
    }
    if (!this.crosshair || !element.contains(this.crosshair)) {
      this.crosshair = document.createElement("div");
      this.crosshair.className = "inn-cross";
      this.crosshair.hidden = true;
      this.crosshair.innerHTML = "<i></i><b></b>";
      element.appendChild(this.crosshair);
    }
    const count = this.seats.length || roster.length;
    if (this.chairs.length !== count) this.buildChairs(count);
    this.syncGuests(roster, count);
    this.view.setSeat(Math.max(0, roster.findIndex(player => player.id === myId)), count);
    this.view.bind(element);
    this.barButton = element.querySelector<HTMLButtonElement>("[data-bar]") ?? undefined;
    if (this.barButton) this.barButton.onclick = () => this.goToBar();
    this.putButton = element.querySelector<HTMLButtonElement>("[data-put]") ?? undefined;
    if (this.putButton) this.putButton.onclick = () => this.putGlass();
    if (this.motionRef.world !== this.view) this.motionRef.world = this.view;
    this.motionRef.onSelf = () => this.followSelf();
    room.dataset.world = "3d";
    const phase = data.state?.phase ?? "";
    if (phase === "result" && this.previousPhase !== "assassin" && data.state) this.shownResult = data.state.phaseId;
    if (phase !== this.previousPhase) {
      this.previousPhase = phase;
      // Back to your own chair at the start of a round and when it ends, so the card is flipped at the seat.
      this.cancelHold();
      this.mixPress = undefined;
      if (phase !== "result") this.shot = undefined;
      if (phase === "lobby" || phase === "reveal" || phase === "result" || (data.state && mustSit(data.state.phase))) {
        this.view.setMode("seat");
        this.view.reset();
      }
      if (phase === "team" && data.priv?.canPropose && !this.motionRef.roaming) this.view.raise(true);
      if (data.state && mustSit(data.state.phase)) this.headingToBar = false;
    }
    this.applyPhase();
    element.toggleAttribute("data-shot", !!this.shot);
    this.draw(performance.now());
  }

  private buildChairs(count: number) {
    for (const chair of this.chairs) this.scene.remove(chair);
    this.chairs = [];
    const proto: T.Group | undefined = this.hall.root.userData.chairProto;
    if (!proto) return;
    for (let i = 0; i < count; i++) {
      const chair = proto.clone();
      const spot = seatSpot(i, count);
      chair.position.set(spot.x, 0, spot.z);
      chair.rotation.y = -spot.angle;
      const shade = this.shade.clone(); shade.position.y = .03; shade.scale.setScalar(.95); chair.add(shade);
      this.scene.add(chair);
      this.chairs.push(chair);
    }
  }

  private syncGuests(players: PlayerPublic[], count: number) {
    for (const [id, guest] of this.guests) {
      const player = players.find(p => p.id === id);
      const avatar = player?.avatar ?? AVATARS[(player?.position ?? 0) % AVATARS.length];
      if (!player || avatar !== guest.avatar) this.removeGuest(id, guest);
    }
    players.forEach((player, i) => {
      const spot = seatSpot(i, count || players.length);
      let guest = this.guests.get(player.id);
      if (!guest) {
        const avatar = player.avatar ?? AVATARS[player.position % AVATARS.length];
        if (!this.wardrobe.has(avatar)) this.wardrobe.set(avatar, costume(avatar));
        const actor = new Actor(this.wardrobe.get(avatar)!);
        const card = this.mkCard();
        guest = {
          actor, avatar, shadow: this.shade.clone(), die: new Die(),
          angle: spot.angle, yaw: -spot.angle, seated: true, step: 0, lift: 0, speed: 0,
          x: spot.x, z: spot.z, y: 0, card: card.root, cardFace: card.face,
        };
        actor.root.traverse(node => { if (node instanceof T.Mesh) node.castShadow = !this.coarse && !this.reduced; });
        this.guests.set(player.id, guest);
        this.scene.add(actor.root, guest.shadow, guest.die.root);
        card.root.rotation.set(pi / 2, 0, spot.angle);
        this.scene.add(card.root);
      }
      guest.angle = spot.angle;
      guest.card.position.set(spot.x * .44, TABLE.top + .014, spot.z * .44);
      if (!this.restSpot.has(guest)) this.restSpot.set(guest, new T.Vector3());
      this.restSpot.get(guest)!.copy(guest.card.position);
    });
  }

  private removeGuest(id: string, guest: Guest) {
    this.scene.remove(guest.actor.root, guest.shadow, guest.die.root, guest.card);
    guest.actor.dispose();
    this.restSpot.delete(guest);
    const glass = this.glasses.get(id), flame = this.flames.get(id);
    disposeAssets(guest.die.root, guest.card, ...glass ? [glass.root] : [], ...flame ? [flame] : []);
    this.glasses.get(id)?.root.removeFromParent();
    this.glasses.delete(id);
    this.flames.get(id)?.removeFromParent();
    this.flames.delete(id);
    this.guests.delete(id);
  }

  /** The server phase, night step and gun state decide what the camera and the table do. */
  private applyPhase() {
    const state = this.state, priv = this.priv, me = this.me;
    const gun = state?.gun;
    const armed = !!priv?.armed && gun?.holder === me;
    if (armed && state?.phase === "assassin" && this.view.mode !== "aim") this.view.setMode("aim");
    if ((!armed || state?.phase !== "assassin") && this.view.mode === "aim") this.view.setMode("seat");
    this.buildFlames(state, priv);
    this.updateNightManners();
    this.gun.visible = false;
    if (this.view.mode === "aim") this.gun.visible = true;
    // The shot plays once when the result arrives.
    if (state?.phase === "result" && state.phaseId !== this.shownResult && !state.recovery) {
      this.shownResult = state.phaseId;
      this.playShot(state);
    }
    if (this.view.mode === "aim" && this.crosshair) this.crosshair.hidden = false;
    else if (this.crosshair) this.crosshair.hidden = true;
  }

  private buildFlames(state: PublicRoomState | undefined, priv: PrivatePlayerState | null | undefined) {
    const want = new Map<string, Flame>();
    if (state?.night && priv?.night?.lit?.length && priv.night.flame) for (const id of priv.night.lit) if (id !== this.me) want.set(id, priv.night.flame);
    for (const [id, mesh] of this.flames) if (!want.has(id)) { mesh.removeFromParent(); disposeAssets(mesh); this.flames.delete(id); }
    for (const [id, flame] of want) {
      let mesh = this.flames.get(id);
      if (!mesh) {
        mesh = new T.Mesh(new T.OctahedronGeometry(.085), new T.MeshBasicMaterial({ color: FLAME_HEX[flame], transparent: true, opacity: .95 }));
        this.flames.set(id, mesh);
        this.scene.add(mesh);
      }
      (mesh.material as T.MeshBasicMaterial).color.setHex(FLAME_HEX[flame]);
      const guest = this.guests.get(id);
      if (guest) {
        const r = Math.hypot(guest.x, guest.z) || 1;
        mesh.position.set(guest.x * (1 - .42 / r), TABLE.top + .34, guest.z * (1 - .42 / r));
      }
      mesh.visible = true;
    }
  }

  private updateNightManners() {
    const night = this.state?.night, priv = this.priv;
    if (!night) { for (const g of this.guests.values()) g.actor.manner(); return; }
    for (const [id, guest] of this.guests) {
      let style: TablePose | undefined;
      if (night.step === "peek") style = id === this.me ? (night.done.includes(id) ? "card" : undefined) : "card";
      else if (night.step === "bow") style = night.done.includes(id) ? "bow" : undefined;
      else if (night.step !== "dawn") {
        if (night.looking && priv?.night?.flame && this.flames.has(id)) style = "raise";
        else if (night.step === "together") style = night.done.includes(id) ? "raise" : "bow";
        else if (id === this.me) style = priv?.night?.raised ? "raise" : priv?.night?.called ? "bow" : "bow";
        else style = "bow";
      }
      guest.actor.manner(style);
    }
  }

  /** How long the shot cinematic still needs before a result card should cover the table. */
  resultHoldMs(): number {
    return this.shot ? Math.max(0, 5600 - (performance.now() - this.shot.start)) : 0;
  }

  private playShot(state: PublicRoomState) {
    const details = state.winnerDetails;
    if (!details?.targetPlayerId || !state.tableRules) return;
    if (!["assassinHit", "assassinMiss", "missionFailure", "vetoLoss"].includes(details.kind)) return;
    const now = performance.now();
    const kind = details.kind === "assassinMiss" ? "miss" : "hit";
    this.shot = { start: now, kind, targetId: details.targetPlayerId };
    this.view.raise(true);
    // Muzzle flash near the shooter's chair.
    const shooterId = details.shooterId ?? state.gun?.holder ?? state.revealedRoles.find(role => role.role === "assassin")?.playerId ?? this.me;
    this.shotShooter = shooterId;
    const shooter = this.guests.get(shooterId);
    const origin = shooter ? new T.Vector3(shooter.x * .62, TABLE.top + .78, shooter.z * .62) : new T.Vector3(0, 1.6, 0);
    const light = new T.PointLight(0xffd28a, 60, 28, 1.6);
    light.position.copy(origin); this.scene.add(light);
    this.flashes.push({ light, until: now + 240, power: 60 });
    for (let i = 0; i < 8; i++) this.addFx(new T.SphereGeometry(.05, 6, 5), 0xffe0a0, origin, origin.clone().add(new T.Vector3((Math.random() - .5) * .5, (Math.random() - .5) * .3, (Math.random() - .5) * .5)), now, 160 + i * 20, { opacity: .8, basic: true });

  }

  /** Called every frame to key the cinematic's pieces. */
  private tickShot(now: number) {
    const shot = this.shot;
    if (!shot) return;
    const age = now - shot.start;
    const shooterId = this.shotShooter ?? this.me;
    const targetId = shot.kind === "miss" ? shooterId : shot.targetId;
    const target = targetId ? this.guests.get(targetId) : undefined;
    if (target) {
      if (shot.kind === "hit") {
        target.actor.manner("slump");
      } else if (shot.kind === "miss" && targetId === shooterId) target.actor.manner("slump");
    }
    if (age > 5200 && this.crosshair) this.crosshair.classList.add("after");
  }

  private walkTo(x: number, z: number) {
    if (!this.motionRef || this.state?.phase && mustSit(this.state.phase)) return;
    this.headingToBar = false;
    this.motionRef.roamTo(x, z);
    this.disc.visible = true;
    const spot = settle(x, z);
    this.disc.position.set(spot.x, underfoot(spot.x, spot.z) + .04, spot.z);
  }

  // ------------------------------------------------------------------ public controls

  play(id: string, action: TavernAction) {
    if (!this.sound.enabled) return;
    const guest = this.guests.get(id);
    if (!guest) return;
    const pos = guest.actor.root.position;
    const local = this.guests.get(this.me)?.actor.root.position;
    const dist = local ? pos.distanceTo(local) : 5;
    point.copy(pos).project(this.view.camera);
    const onTable = Math.hypot(pos.x, pos.z) < TABLE.radius + .5;
    const surface = onTable ? "felt" : Math.hypot(pos.x, pos.z) < 5 ? "felt" : "wood";
    const own = id === this.me;
    this.sound.play(action, { surface, pan: point.x * (own ? .25 : .86), speed: guest.speed, gain: own ? 1 : (action === "step" ? .36 : .67) / (1 + .17 * dist) });
  }

  gesture(event: TableGesture) {
    const guest = this.guests.get(event.playerId);
    if (!guest) return;
    const now = performance.now();
    guest.actor.gesture(event.gesture, now);
    if (event.gesture === "dice" && event.value && event.value >= 1 && event.value <= 6) {
      const start = guest.actor.root.position.clone();
      start.y += 1.79;
      guest.die.roll(start, guest.angle, event.value, now);
    }
  }

  // ------------------------------------------------------------------ input

  private keys = new AbortController();
  private bindKeys() {
    const signal = this.keys.signal;
    window.addEventListener("blur", () => this.cancelHold(), { signal });
    document.addEventListener("visibilitychange", () => { if (document.hidden) this.cancelHold(); }, { signal });
    window.addEventListener("pointercancel", e => { if (e.pointerId === this.heldPointer) this.cancelHold(); this.mixPress = undefined; }, { signal });

    window.addEventListener("keydown", event => this.onKey(event, true), { signal, capture: true });
    window.addEventListener("keyup", event => this.onKey(event, false), { signal });
    window.addEventListener("pointerdown", event => this.onPointer(event), { signal, capture: true });
    window.addEventListener("pointerup", event => this.onPointerUp(event), { signal, capture: true });
    window.addEventListener("pointermove", event => {
      if (this.disposed || !this.stage?.isConnected) return;
      this.pointer = { x: event.clientX, y: event.clientY };
    }, { signal, passive: true });
  }

  private typing(target: EventTarget | null) {
    return target instanceof Element && !!target.closest("input,textarea,select,[contenteditable=true]");
  }

  private onKey(event: KeyboardEvent, down: boolean) {
    if (!down) {
      if (event.code === "Space" && this.heldPointer === undefined) this.cardHeld = false;
      return;
    }
    if (this.disposed || !this.stage?.isConnected || this.typing(event.target) ||
        event.altKey || event.metaKey || event.ctrlKey || event.isComposing || document.querySelector(".modal-overlay,.game-result-overlay")) return;
    const mode = this.view.mode;
    const key = event.code;
    if (mode === "mix" && key === "Escape") {
      this.leaveBar();
      event.preventDefault();
      return;
    }
    if (mode === "mix" && /^Digit[1-6]$/.test(key)) {
      if (!this.hall.counter.busy && !this.cups[this.me]?.left) this.pickBottle(Number(key.at(-1)) - 1);
      event.preventDefault();
      return;
    }
    if (key === "KeyF" && mode !== "mix") {
      if (!event.repeat) this.view.raise(!this.view.raised);
      return;
    }
    if (key === "KeyE") {
      if (!event.repeat) this.use();
      event.preventDefault();
      return;
    }
    if (mode === "mix" && key === "KeyR") {
      if (!event.repeat) this.putGlass();
      event.preventDefault();
      return;
    }
    if (key !== "Space" && !(mode === "aim" && key === "Enter")) return;
    if (event.target instanceof Element && event.target.closest("button,[role=button],summary,a") && !this.state?.night) return;
    const night = this.state?.night;
    if (mode === "aim") {
      if (!event.repeat) this.fire();
    } else if (mode === "mix") {
      if (!event.repeat) this.use();
    } else if (night) {
      if (!event.repeat && !night.paused) {
        const priv = this.priv?.night;
        if (night.step === "peek") this.holdCard();
        else if (night.step === "bow" && !night.done.includes(this.me)) this.hooks?.act("bow");
        else if (priv?.raised) this.hooks?.act("lower");
        else if (priv?.called && !night.looking && night.step !== "dawn") this.hooks?.act("rise");
      }
    } else if (this.cardTarget()) {
      if (!event.repeat) this.holdCard();
    } else return;
    event.preventDefault();
  }

  private cardHeld = false;
  private cardSince = 0;
  private showUntil = 0;
  private peekSent = false;
  private heldPointer?: number;
  private cancelHold() {
    this.cardHeld = false;
    this.peekSent = false;
    this.showUntil = 0;
    this.heldPointer = undefined;
  }
  private holdCard(pointerId?: number) {
    if (!this.cardTarget()) return;
    this.cardHeld = true;
    this.heldPointer = pointerId;
    this.cardSince = performance.now();
    this.peekSent = false;
  }
  // Use the existing turn animation for a tap on the panel as well as a held card.
  revealCard() {
    if (!this.priv?.role || !this.state?.night || this.state.recovery || this.motionRef.roaming) return;
    this.view.reset();
    this.cardSince = performance.now();
    this.showUntil = this.cardSince + 2500;
    this.peekSent = true;
  }

  private onPointer(event: PointerEvent) {
    if (this.disposed || !this.stage?.isConnected || !(event.target instanceof Element)) return;
    if (event.button !== 0 || !this.stage.contains(event.target) || event.target.closest("button,[data-camera],.player-card[role=button]")) return;
    const rect = this.stage.getBoundingClientRect();
    if (this.view.mode === "aim") return;
    if (this.view.mode === "mix") {
      const counter = this.hall.counter;
      if (counter.busy || this.cups[this.me]?.left) return;
      const glass = this.onGlass(event);
      const index = glass ? -1 : this.bottleAt(event.clientX, event.clientY);
      // Only raycast all the cabinet instances on a press, never in the render loop.
      const slot = !glass && index < 0
        ? this.view.pick(event.clientX,event.clientY,[counter.shelves.stock])?.instanceId : undefined;
      if (index !== -1 || slot !== undefined || glass) {
        if (slot !== undefined) this.pickBottle(counter.shelves.slots[slot].pour, slot);
        else if (index !== -1) this.pickBottle(index);
        this.mixPress = event.pointerId;
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    // A press on your own card on the table lifts it.
    const guest = this.guests.get(this.me);
    if (!guest || !this.cardTarget()) return;
    if (this.view.mode === "seat") {
      point.copy(guest.card.position).project(this.view.camera);
      const sx = (point.x * .5 + .5) * this.width, sy = (.5 - point.y * .5) * this.height;
      if (Math.hypot(event.clientX - sx, event.clientY - sy) < Math.min(rect.width, rect.height) * .085) {
        this.holdCard(event.pointerId); event.preventDefault(); event.stopPropagation();
      }
    }
  }

  private onPointerUp(event: PointerEvent) {
    if (event.pointerId === this.mixPress) {
      this.mixPress = undefined;
      if (this.view.mode === "mix" && this.onGlass(event)) this.use();
    }
    if (event.pointerId === this.heldPointer) this.cancelHold();
  }

  private cardTarget() {
    const state = this.state;
    return !!state && !state.recovery && !!this.priv?.role && this.view.mode === "seat" &&
      !this.motionRef.roaming && (state.night ? state.night.step === "peek" && !state.night.paused :
        ["team", "speech", "vote", "mission", "reveal"].includes(state.phase));
  }

  private fire() {
    if (this.view.mode !== "aim" || !this.priv?.canAssassinate) return;
    const target = this.aimTarget();
    if (!target) { this.hooks?.toast("准星还没对准任何人。"); return; }
    this.hooks?.fire(target.id);
  }

  /** The seat nearest the crosshair, if any is within reach of the shot. */
  private aimTarget(): PlayerPublic | null {
    const state = this.state;
    if (!state || !this.stageRect) return null;
    const rect = this.stageRect, cam = this.view.camera;
    const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
    let best: PlayerPublic | null = null, bestDistance = Math.min(76, rect.width * .14, rect.height * .15);
    const revealed = new Set(state.revealedRoles.map(r => r.playerId));
    for (const player of state.players) {
      if (player.id === this.me || revealed.has(player.id)) continue;
      const guest = this.guests.get(player.id);
      if (!guest) continue;
      point.set(guest.x, 1.96 + guest.y, guest.z).project(cam);
      if (point.z > 1) continue;
      const sx = (point.x * .5 + .5) * this.width, sy = (.5 - point.y * .5) * this.height;
      const distance = Math.hypot(sx - cx, sy - cy);
      if (distance < bestDistance) { bestDistance = distance; best = player; }
    }
    return best;
  }

  private sip() {
    const now = performance.now();
    if (!this.cups[this.me]?.left || now - this.lastSipSent < SIP_COOLDOWN_MS) return;
    this.lastSipSent = now;
    this.hooks?.scene({ op: "sip" });
  }

  private goToBar() {
    if (!this.state || this.state.recovery || mustSit(this.state.phase)) return;
    if (this.view.mode === "mix") return this.leaveBar();
    if (this.byBar) return this.enterBar();
    if (this.view.mode === "overview") this.view.setMode("seat");
    this.walkTo(SPOTS.mix.x, SPOTS.mix.z + .37);
    this.headingToBar = !!this.motionRef.destination;
  }

  private enterBar() {
    this.headingToBar = false;
    this.view.setMode("mix");
  }

  private putGlass() {
    if (this.view.mode !== "mix" || this.hall.counter.busy || !this.cups[this.me]) return;
    this.hall.counter.reset();
    this.hooks?.scene({ op: "put" });
  }

  private pickBottle(index: number, slot?: number) {
    if (this.hall.counter.select(index, slot)) this.sound.play("pick");
  }

  private startPour(index: number, now: number) {
    this.hall.counter.pour(index, now);
    this.sound.play("pour");
  }

  private leaveBar() {
    if (this.cups[this.me]?.left) this.sound.play("clink");
    this.mixPress = undefined;
    this.hall.counter.reset();
    this.view.setMode(this.motionRef.roaming ? "follow" : "seat");
    // The counter faces north regardless of the player's chair.
    if (this.view.mode === "follow") this.view.yaw = Math.PI - .33;
  }

  private use() {
    if (this.view.mode === "aim" || !this.state || this.state.recovery || mustSit(this.state.phase)) return;
    const counter = this.hall.counter;
    if (this.view.mode === "mix") {
      if (counter.busy) return;
      if (this.cups[this.me]?.left) this.leaveBar();
      else if (counter.selected >= 0) this.pour(counter.selected);
    } else if (this.cups[this.me]?.left) this.sip();
    else if (this.byBar) this.enterBar();
  }

  private onGlass(event: PointerEvent) {
    const glass = this.hall.counter.glass.root;
    point.copy(glass.position);
    point.y += .17;
    point.project(this.view.camera);
    const x = (point.x + 1) * this.width / 2, y = (1 - point.y) * this.height / 2;
    return Math.hypot(event.clientX - x, event.clientY - y) <= 30 ||
      !!this.view.pick(event.clientX, event.clientY, [glass]);
  }

  /** Which house bottle is under a screen position, or -1. */
  private bottleAt(clientX: number, clientY: number): number {
    const hit = this.view.pick(clientX, clientY, this.hall.counter.bottles);
    if (!hit) return -1;
    let node: T.Object3D | null = hit.object;
    while (node) { const index = this.hall.counter.bottles.findIndex(bottle => bottle === node); if (index >= 0) return index; node = node.parent; }
    return -1;
  }

  /** Pour one measure from a house bottle into the glass in hand. */
  private pour(pour: number) {
    const cup = this.cups[this.me];
    if (cup && cup.left > 0) { this.hooks?.toast("手里已经有一杯了，先喝完或放下。"); return; }
    if (cup && cup.mix.length >= MEASURES) { this.hooks?.toast("三份已经倒满了。"); return; }
    const now = performance.now();
    if (now - this.lastPourSent < SCENE_COOLDOWN_MS + 40) return;
    this.lastPourSent = now;
    this.hooks?.scene({ op: "pour", pour });
  }

  private mixPress?: number;
  private pointer?: { x: number; y: number };
  private lastPourSent = 0;
  private lastSipSent = 0;

  private followSelf() {
    const roaming = this.motionRef.roaming;
    if (roaming && !mustSit(this.state?.phase ?? "lobby") && this.view.mode === "seat" && !this.state?.night) this.view.setMode("follow");
    if (!roaming && (this.view.mode === "follow" || this.view.mode === "mix")) this.view.setMode("seat");
  }

  // ------------------------------------------------------------------ frame loop

  private paint = (now: number) => {
    if (this.disposed) return;
    this.frame = requestAnimationFrame(this.paint);
    if (document.hidden || !this.stage?.isConnected || now - this.last < 1000 / (this.coarse || this.inFoyer ? 31 : 62)) return;
    try { this.draw(now); } catch (error) { console.warn("3D scene unavailable", error); this.fallback(); }
  };

  private draw(now: number) {
    const stage = this.stage!;
    const rect = stage.getBoundingClientRect();
    if (!rect.width || rect.bottom < 0 || rect.top > innerHeight) return;
    this.stageRect = rect;
    if (this.width !== innerWidth || this.height !== innerHeight) {
      this.width = innerWidth; this.height = innerHeight;
      // Cap the backing buffer on Retina / 4K screens independently of server RAM.
      const ratio = Math.min(Math.max(devicePixelRatio, this.coarse ? 1.35 : 1.5), 2, Math.sqrt(3600000 / (this.width * this.height)));
      this.maxRatio = ratio;
      this.sampleFrames = this.sampleDuration = 0;
      this.gpu.setDrawingBufferSize(this.width, this.height, ratio);
    }
    // Scale the render buffer down on slow devices without changing physics or pointer coordinates.
    const elapsed = now - this.last;
    if (elapsed > 14 && elapsed < 500) {
      this.sampleFrames++;
      this.sampleDuration += elapsed;
    }
    if (this.sampleFrames >= 45) {
      const mean = this.sampleDuration / this.sampleFrames;
      const ratio = this.gpu.getPixelRatio();
      const target = this.coarse || this.inFoyer ? 33 : 20;
      const scale = mean > target * 1.5 ? .83 : mean < target * 1.04 ? 1.09 : 1;
      const next = clamp(ratio * scale, Math.min(this.maxRatio, .92), this.maxRatio);
      if (Math.abs(next - ratio) > .055) this.gpu.setDrawingBufferSize(this.width, this.height, next);
      this.sampleFrames = this.sampleDuration = 0;
    }
    const dt = clamp(elapsed * .001, .001, .07);
    this.last = now;
    const mine = this.guests.get(this.me);
    const camera = this.view.camera;
    if (this.inFoyer) {
      const aspect = this.width / this.height;
      const angle = this.foyerAngle + (this.reduced ? 0 : Math.sin(now * .00017) * .065);
      const distance = 7.2;
      camera.position.set(distance * Math.sin(angle), 3.48, distance * Math.cos(angle));
      camera.fov = T.MathUtils.radToDeg(2 * Math.atan(.5 / Math.min(1.09, aspect * 1.15)));
      camera.aspect = aspect;
      camera.lookAt(0, aspect < .61 ? 1.45 : aspect < .92 ? .85 : 1.53, 0);
      camera.updateProjectionMatrix();
      this.hall.update(now, dt, false);
      this.gpu.render(this.scene, camera);
      return;
    }
    this.followSelf();
    this.view.update(rect, mine?.actor.root.position, clamp(elapsed * .001, .001, .4), this.width, this.height);
    // From above the table the camera rises through the roof; the beams and chandelier would fill the view.
    this.hall.sky.visible = this.view.elevation < .24 && camera.position.y < ROOM.height - .25;
    const offsetX = this.width * .5 - rect.x, offsetY = this.height * .5 - rect.y;

    this.hall.update(now, dt, this.view.mode === "mix");
    this.tickProps(now, dt);
    this.tickShot(now);

    // Where the local player is allowed to stand decides what the camera is doing.
    if (mustSit(this.state?.phase ?? "lobby") && this.view.mode === "follow") this.view.setMode("seat");
    const localSeat = (this.view.mode === "seat" || this.view.mode === "aim" || this.view.mode === "mix" ||
      (this.view.mode === "overview" && this.view.elevation < .36));
    const myIndex = this.guestIndex(this.me);
    this.chairs.forEach((chair, i) => { chair.visible = i !== myIndex || !localSeat; });

    for (const [id, guest] of this.guests) {
      const pose = this.motionRef.pose(id);
      const roaming = !!pose?.position || (id === this.me && this.motionRef.roaming);
      guest.seated = !roaming;
      const spot = seatSpot(this.guestIndex(id), Math.max(1, this.seats.length));
      if (!roaming) {
        guest.x = spot.x; guest.z = spot.z; guest.y = 0; guest.yaw = -spot.angle; guest.speed = 0;
      } else {
        const sim = id === this.me ? this.motionRef.localPose : undefined;
        if (sim) {
          guest.x = sim.x; guest.z = sim.z; guest.y = sim.y; guest.yaw = sim.yaw;
          guest.speed = clamp(Math.hypot(sim.vx, sim.vz) / WALK_SPEED, 0, 1);
        } else if (pose?.position) {
          const { x, z } = toWorld(pose.position);
          const dx = x - guest.x, dz = z - guest.z, d = Math.hypot(dx, dz);
          if (d > .002) guest.yaw = Math.atan2(dx, dz);
          const ease = 1 - Math.exp(-dt * 22);
          guest.x = lerp(guest.x, x, ease); guest.z = lerp(guest.z, z, ease);
          guest.speed = clamp(d * ease / dt / WALK_SPEED, 0, 1);
        }
      }
      const u = clamp((now - (pose?.jumpAt ?? -Infinity)) / HOP_MS, 0, 1);
      const jump = u < 1 ? 4 * u * (1 - u) : 0;
      if (guest.airborne !== undefined && u >= 1) { if (now - guest.airborne < HOP_MS + 300) this.play(id, "land"); guest.airborne = undefined; }
      if (pose?.jumpAt !== undefined && u < 1 && guest.airborne !== pose.jumpAt) guest.airborne = pose.jumpAt;
      const ground = roaming ? underfoot(guest.x, guest.z) : 0;
      const hopY = roaming ? (id === this.me ? guest.y : ground + JUMP_HEIGHT * jump) : 0;
      guest.lift = lerp(guest.lift, hopY, 1 - Math.exp(-dt * 30));
      const root = guest.actor.root;
      root.position.set(guest.x, guest.lift, guest.z);
      root.visible = this.view.mode !== "mix" && !(id === this.me && localSeat);
      // The flat view's marker uses floor coordinates. Its label must follow the 3D feet here.
      if (pose?.pawn && id !== this.me) {
        point.set(guest.x, guest.lift, guest.z).project(camera);
        const pawn = pose.pawn;
        pawn.hidden = point.z > 1 || point.z < -1 || this.view.mode === "mix";
        if (!pawn.hidden) {
          pawn.style.left = Math.round(offsetX + point.x * this.width * .5) + "px";
          pawn.style.top = Math.round(offsetY - point.y * this.height * .5) + "px";
        }
      }
      guest.shadow.visible = roaming && root.visible;
      guest.shadow.position.set(guest.x, ground + .02, guest.z);
      guest.shadow.scale.setScalar(.95 - jump * .25);
      const seatEl = this.seats[this.guestIndex(id)];
      const selected = seatEl?.firstElementChild?.classList.contains("selected");
      const since = now - (this.glasses.get(id)?.sippedAt ?? -Infinity);
      guest.actor.sip = Math.sin(pi * clamp(since / 860, 0, 1));
      guest.actor.carrying = !!this.cups[id]?.left || since < 850;
      guest.actor.animate(now, dt, this.guestIndex(id), !roaming, guest.yaw, roaming ? guest.speed : 0, roaming ? jump : 0, Number(selected || seatEl?.matches(":hover")));
      if (roaming && guest.speed > .12) {
        guest.step += dt * guest.speed;
        if (guest.step >= .215) { this.play(id, "step"); guest.step %= .215; }
      }
      guest.die.update(now);
      if (id === this.me && this.disc.visible && Math.hypot(guest.x - this.disc.position.x, guest.z - this.disc.position.z) < .3) this.disc.visible = false;

      // The card on the table: lifted while held, turned to show its face.
      this.drawCard(id, guest, now, camera);
      this.drawGlass(id, guest, now, camera, roaming);
    }

    // Flames burn and fade.
    for (const [id, flame] of this.flames) {
      const guest = this.guests.get(id);
      const visible = !!(this.state?.night && this.priv?.night?.lit?.includes(id) && guest);
      flame.visible = visible;
      if (!visible || !guest) continue;
      const phase = Math.sin(now * .008 + guest.angle * 3);
      flame.scale.setScalar(.85 + .2 * phase);
      flame.position.y = TABLE.top + .34 + Math.sin(now * .004 + guest.angle * 2) * .03;
      flame.rotation.y = now * .002;
    }

    const aimed = this.view.mode === "aim" ? this.aimTarget() : null;
    this.tickAim(now, camera, rect, aimed);
    this.tickPrompt(aimed);
    this.tickFx(now, dt);

    // Middle label + seat anchors projected from the table.
    const middle = point.set(0, 1.19, 0).project(camera);
    const cx = offsetX + middle.x * this.width * .5, cy = offsetY - middle.y * this.height * .5;
    if (this.center) {
      this.center.style.left = cx + "px";
      this.center.style.top = cy + "px";
      // Leave the candle visible in the lobby. Centre the actual game prompts over the felt.
      const offset = this.state?.phase === "lobby" || this.view.mode !== "overview" || this.view.roomView;
      this.center.classList.toggle("inn-offset", offset);
    }
    this.seats.forEach((seat, i) => {
      const id = seat.dataset.playerId ?? "";
      const guest = id ? this.guests.get(id) : undefined;
      if (!guest) { seat.hidden = true; return; }
      const anchor = seatSpot(i, Math.max(1, this.seats.length));
      const projected = point.set(anchor.x, 1.7, anchor.z).project(camera);
      const sx = offsetX + projected.x * this.width * .5, sy = offsetY - projected.y * this.height * .5;
      const limit = Math.min(rect.width * .092, 64);
      // From the chair only what is in frame is shown. From above the table every seat stays
      // reachable, even on a phone where the projected point can fall outside the stage box.
      const wide = this.view.mode === "overview";
      const edge = Math.min(rect.height * .085, 52), top = Math.min(rect.height * .076, 54);
      const hide = this.view.roomView || (id === this.me && localSeat) || Math.abs(projected.z) > 1 ||
        this.view.mode === "mix" || this.view.mode === "follow" ||
        (!wide && (sx < -20 || sx > rect.width + 20 || sy < 0 || sy > rect.height + 20));
      seat.hidden = hide;
      seat.classList.toggle("inn-nearby", this.view.mode === "follow");
      if (hide) return;
      const px = clamp(sx, limit, rect.width - limit);
      const py = wide ? clamp(sy, top, Math.max(top, rect.height - edge)) : sy;
      seat.style.left = px + "px";
      seat.style.top = py + "px";
      const tagY = point.set(anchor.x, 1.27, anchor.z).project(camera);
      const direction = guest.angle + this.view.heading;
      const side = Math.sin(direction);
      // On a wide screen keep the far guests' names inside the rim, clear of nearby faces.
      const inset = !wide && rect.width >= 540 && this.seats.length >= 6 && Math.cos(direction) > -.1;
      const push = side * Math.pow(Math.abs(side), 5) * Math.min(rect.width * .05, 65) * (inset ? -.55 : 1);
      const labelX = clamp(sx + push, limit, rect.width - limit) - px;
      const stagger = !wide && this.seats.length >= 8 && rect.width < 540
        ? Math.max(0, .20 - Math.cos(direction)) * 36 : 0;
      seat.style.setProperty("--label-x", Math.round(labelX) + "px");
      seat.style.setProperty("--label-y", Math.round(offsetY - tagY.y * this.height * .5 - sy + 5 + stagger) + "px");
      seat.classList.toggle("is-aimed", aimed?.id === id);
      seat.classList.toggle("is-lit", !!this.flames.get(id)?.visible);
    });
    this.gpu.render(this.scene, camera);
  }

  private guestIndex(id: string) {
    return Math.max(0, this.state?.players.findIndex(player => player.id === id) ?? 0);
  }

  private drawCard(id: string, guest: Guest, now: number, camera: T.PerspectiveCamera) {
    const state = this.state;
    const night = state?.night;
    const mine = id === this.me;
    const held = mine && this.view.mode === "seat" && !this.motionRef.roaming &&
      ((this.cardHeld && this.cardTarget()) || now < this.showUntil);
    if (mine) this.stage?.toggleAttribute("data-peeking", held);
    guest.card.visible = !!state && !state.recovery && !!this.priv?.role &&
      (held || (night ? night.step === "peek" : ["team", "vote", "mission", "speech", "assassin", "reveal"].includes(state.phase)));
    if (!guest.card.visible) return;
    if (held) {
      const raised = clamp((now - this.cardSince) / LIFT_MS, 0, 1);
      if (!this.peekSent && raised >= 1 && night?.step === "peek" && !night.done.includes(id)) {
        this.peekSent = true;
        this.hooks?.act("peek");
      }
      const title = this.priv?.roleName;
      const side = this.priv?.side;
      if (title && side && guest.cardFace.userData.title !== title) {
        const canvas = document.createElement("canvas");
        canvas.width = 400; canvas.height = 576;
        const ink = canvas.getContext("2d")!;
        ink.fillStyle = "#fff7e2";
        ink.fillRect(0, 0, 400, 576);
        ink.strokeStyle = "#c99b4e";
        ink.lineWidth = 6;
        ink.strokeRect(16, 16, 368, 544);
        ink.lineWidth = 2;
        ink.strokeRect(26, 26, 348, 524);
        ink.fillStyle = side === "good" ? "#07594e" : "#8d2731";
        ink.textAlign = "center";
        ink.font = "bold 60px serif";
        ink.fillText(title, 200, 285, 360);
        ink.font = "bold 38px serif";
        ink.fillText(FACTION_NAMES[side], 200, 362);
        const texture = new T.CanvasTexture(canvas);
        texture.colorSpace = T.SRGBColorSpace;
        guest.cardFace.map?.dispose();
        guest.cardFace.map = texture;
        guest.cardFace.userData.title = title;
        guest.cardFace.needsUpdate = true;
      }
      // Lift the card from the felt to right in front of the eye, then turn it over.
      const eye = camera.position;
      const fwd = new T.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      const ease = raised * raised * (3 - 2 * raised);
      const rect = this.stageRect!;
      const focal = this.height / (2 * Math.tan(T.MathUtils.degToRad(camera.fov) * .5));
      const distance = focal * .72 / Math.min(rect.height * .62, rect.width * .84, 340);
      const hover = eye.clone().addScaledVector(fwd, distance);
      guest.card.position.lerpVectors(this.cardRest(guest), hover, ease);
      guest.card.quaternion.copy(camera.quaternion);
      const turn = clamp((raised - .35) / .5, 0, 1);
      guest.card.rotateY(pi * (1 - turn));
      guest.card.rotateZ(Math.sin(ease) * .03);
      guest.card.scale.setScalar(1);
      guest.cardFace.emissiveIntensity = .25 + .35 * ease;
    } else {
      guest.card.position.copy(this.cardRest(guest));
      guest.card.rotation.set(pi / 2, 0, guest.angle);
      guest.card.scale.setScalar(1);
      guest.cardFace.emissiveIntensity = .18;
    }
  }

  private cardRest(guest: Guest) {
    return this.restSpot.get(guest) ?? guest.card.position;
  }

  private drawGlass(id: string, guest: Guest, now: number, camera: T.PerspectiveCamera, roaming: boolean) {
    const cup = this.cups[id];
    const glass = this.glasses.get(id);
    const isMe = id === this.me;
    if (!guest.actor.carrying || this.view.mode === "mix") {
      if (glass) glass.root.visible = false;
      return;
    }
    const g = glass ?? this.glassOf(id);
    const mix = cup?.mix ?? g.recipe ?? [];
    if (g.recipe !== mix && mix.length) {
      g.recipe = mix;
      const hex = brew(mix).color;
      g.mesh.color.setHex(hex);
      g.mesh.emissive.setHex(hex);
    }
    const fill = ((cup?.left ?? 0) + 1 - T.MathUtils.smoothstep(now - g.sippedAt,220,550)) / SIPS;
    g.liquid.visible = fill > 0;
    const radius = .91 + .09 * fill;
    g.liquid.scale.set(radius, fill, radius);
    g.liquid.position.y = .042 + .131 * fill;
    g.liquid.rotation.y = now * .0008;
    if (isMe && this.view.mode === "seat") {
      // First-person glass held at the lower corner of the view.
      const right = new T.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
      const down = new T.Vector3(0, -1, 0).applyQuaternion(camera.quaternion);
      const fwd = new T.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      const sip = guest.actor.sip;
      g.root.visible = true;
      const rect = this.stageRect!;
      const focal = this.height / (2 * Math.tan(T.MathUtils.degToRad(camera.fov) * .5));
      const size = Math.min(rect.width, rect.height);
      g.root.position.copy(camera.position).addScaledVector(right, rect.width * .31 / size)
        .addScaledVector(down, rect.height * .37 / size - sip * .09).addScaledVector(fwd, focal / size);
      g.root.quaternion.copy(camera.quaternion);
      g.root.rotateX(.19);
      g.root.rotateZ(sip * -.4);
      g.root.scale.setScalar(.57);
      return;
    }
    g.root.visible = true;
    g.root.rotation.set(0, 0, 0);
    if (roaming || guest.actor.sip > .01) {
      guest.actor.grip(g.root.position);
      g.root.position.y -= .028;
      g.root.rotation.set(-guest.actor.sip*.32, guest.actor.root.rotation.y, 0, "YXZ");
      g.root.scale.setScalar(.72);
    } else {
      const k = (Math.hypot(guest.x, guest.z) - .94) / (Math.hypot(guest.x, guest.z) || 1);
      g.root.position.set(guest.x * k + .38 * Math.cos(guest.angle), TABLE.top + .006, guest.z * k + .38 * Math.sin(guest.angle));
      g.root.scale.setScalar(.57);
    }
  }

  private tickProps(now: number, dt: number) {
    const sim = this.motionRef.localPose;
    this.byBar = !!sim && this.motionRef.roaming && near("mix", sim.x, sim.z);
    if (this.headingToBar && !this.motionRef.destination) {
      this.headingToBar = false;
      if (this.byBar && this.view.mode === "follow") this.enterBar();
    }
    const counter = this.hall.counter;
    const mixing = this.view.mode === "mix";
    const cup = this.cups[this.me];
    const mix = cup?.mix;
    if (mix !== this.mixedRecipe) {
      this.mixedRecipe = mix;
      this.mixedColor = mix?.length ? brew(mix).color : 0xffffff;
    }
    counter.hover = mixing && !this.coarse && this.pointer ? this.bottleAt(this.pointer.x, this.pointer.y) : -1;
    const measures = cup?.left ? cup.left / SIPS * MEASURES : mix?.length ?? 0;
    counter.update(now, dt, mixing, measures, this.mixedColor);
    if (this.putButton) {
      const hidden = !mixing || counter.busy || !cup;
      if (this.putButton.hidden !== hidden) this.putButton.hidden = hidden;
    }
    if (this.barButton) {
      const title = mixing ? "离开吧台" : this.headingToBar ? "前往中" : "吧台";
      if (this.barButton.textContent !== title) this.barButton.textContent = title;
    }
  }

  private tickPrompt(aimed: PlayerPublic | null) {
    const el = this.prompt;
    if (!el) return;
    const state = this.state, mode = this.view.mode, cup = this.cups[this.me];
    let text = "", active = false;
    if (state?.night?.step === "peek" && mode === "seat" && !state.night.paused && !state.night.done.includes(this.me)) {
      text = this.coarse ? "按住桌上的牌查看身份" : "按住桌上的牌或空格查看身份";
    } else if (mode === "aim") {
      text = aimed ? `向 ${aimed.name} 开枪` : "拖动瞄准，准星变红后开枪";
      active = !!aimed && !!this.priv?.canAssassinate;
    } else if (mode === "mix") {
      const counter = this.hall.counter;
      const bottle = POURS[counter.selected];
      const count = cup?.mix.length ?? 0;
      const label = counter.busy ? "倒酒中" : bottle ? bottle.name + " · 倒入杯中" : "选一瓶酒，再点杯子";
      text = !counter.busy && cup?.left ? "端起酒杯 · 离开吧台" : label + "  " + count + "/" + MEASURES;
      active = !counter.busy && (!!cup?.left || !!bottle);
    } else if (state && !state.recovery && !mustSit(state.phase)) {
      if (mode === "follow" && this.byBar && !cup?.left) text = "调酒";
      else if (cup?.left && state.phase !== "result") text = `抿一口 · 还剩 ${cup.left} 口`;
      active = !!text;
      if (active && !this.coarse) text = "E · " + text;
    }
    if (el.textContent !== text) el.textContent = text;
    if (el instanceof HTMLButtonElement && el.disabled === active) el.disabled = !active;
    el.classList.toggle("on", !!text);
    if (el.dataset.mode !== mode) el.dataset.mode = mode;
    if (this.stage && this.stage.dataset.mode !== mode) this.stage.dataset.mode = mode;
  }

  private tickAim(now: number, camera: T.PerspectiveCamera, rect: DOMRect, target: PlayerPublic | null) {
    if (this.view.mode !== "aim") return;
    const guest = this.guests.get(this.me);
    if (!guest) return;
    // The revolver sits in the lower right of the view, following the aim.
    const cam = camera;
    const right = new T.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
    const down = new T.Vector3(0, -1, 0).applyQuaternion(cam.quaternion);
    const fwd = new T.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const recoil = this.shot && now - this.shot.start < 180 ? 1 - (now - this.shot.start) / 180 : 0;
    this.gun.visible = true;
    const focal = this.height / (2 * Math.tan(T.MathUtils.degToRad(cam.fov) * .5));
    const distance = .64;
    const x = rect.width * .22 / focal, y = rect.height * .32 / focal;
    this.gun.position.copy(cam.position).addScaledVector(right, distance * x).addScaledVector(down, distance * y - recoil * .06).addScaledVector(fwd, distance);
    this.gun.quaternion.copy(cam.quaternion);
    this.gun.rotateY(-pi + Math.atan(x));
    this.gun.rotateX(-Math.atan(y));
    this.gun.rotateZ(recoil * -.35);
    if (this.crosshair) {
      this.crosshair.classList.toggle("hot", !!target);
      this.crosshair.style.left = rect.width / 2 + "px";
      this.crosshair.style.top = rect.height / 2 + "px";
    }
    void guest;
  }

  private tickFx(now: number, dt: number) {
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i];
      const left = f.until - now;
      if (left <= 0) { f.mesh.removeFromParent(); f.mesh.geometry.dispose(); (f.mesh.material as T.Material).dispose(); this.fx.splice(i, 1); continue; }
      f.mesh.visible = now >= f.start;
      if (!f.mesh.visible) continue;
      const life = (now - f.start) / (f.until - f.start);
      f.mesh.position.lerpVectors(f.from, f.to, Math.min(1, life * 1.4));
      (f.mesh.material as T.MeshBasicMaterial).opacity *= Math.max(.6, 1 - dt * .6);
    }
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      if (now >= f.until) { f.light.removeFromParent(); this.flashes.splice(i, 1); continue; }
      f.light.intensity = f.power * clamp((f.until - now) / 400, 0, 1);
    }
    if (this.shot && now - this.shot.start > 5600) {
      this.shot = undefined;
      this.stage?.removeAttribute("data-shot");
      this.updateNightManners();
    }
    this.disc.scale.setScalar(1 + .14 * Math.sin(now * .01));
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.keys.abort();
    this.view.dispose();
    this.motionRef.world = undefined;
    this.motionRef.onSelf = undefined;
    this.host?.parentElement?.removeAttribute("data-world");
    this.host?.replaceChildren();
    const outfits = Array.from(this.wardrobe.values()).flatMap(outfit => Object.values(outfit));
    this.scene.environment?.dispose();
    disposeAssets(this.scene, this.shade, ...outfits);
    this.scene.traverse(node => { if (node instanceof T.Light && node.shadow) node.shadow.dispose(); });
    this.gpu.dispose();
    this.gpu.forceContextLoss();
  }
}

function contactShade() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, "#0d0708d9"); gradient.addColorStop(.58, "#0d070870"); gradient.addColorStop(1, "#0d070800");
  ctx.fillStyle = gradient; ctx.fillRect(0, 0, 64, 64);
  const map = new T.CanvasTexture(canvas);
  const shadow = new T.Mesh(new T.PlaneGeometry(1.5, 1.35), new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false, opacity: .8 }));
  shadow.rotation.x = -pi / 2;
  return shadow;
}
