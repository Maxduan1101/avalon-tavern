import * as T from "three";
import { type PlayerPublic, type PrivatePlayerState, type PublicRoomState } from "../../shared/game";
import { hasAnimalPack, visibleOutfit } from "../animals";
import { HeadMotion } from "./headMotion";
import { Actor as AnimalActor, OutfitLibrary } from "./animalActor";
import { FIRE_MS, SHOT_MS, ShotTrail, shotCast, shotCamera, type Shot } from "./shot";
import { glove, muzzle } from "./handProps";
import { headAllowed, isAnimal, type HeadEvent, type HeadPose, type Avatar, type TableGesture } from "../../shared/tavern";
import { DEFAULT_FIXTURES, FIXTURES, nearestFixture, canReachFixture, type Fixture } from "../../shared/fixtures";
import { BAR, ROOM, SPOTS, TABLE, mustSit, near, seatSpot, settle, toWorld } from "../../shared/floorPlan";
import { FLIGHT_HEIGHT, WALK_SPEED, HOP_MS, JUMP_HEIGHT, underfoot } from "../../shared/parkour";
import { DrinkAura } from "./drinkAura";
import { blend, type DrinkEffects, MEASURES, POURS, SIPS } from "../../shared/drinks";
import { SCENE_COOLDOWN_MS, SIP_COOLDOWN_MS, type CupState, type SceneEcho, type SceneOp } from "../../shared/saloon";
import type { Flame } from "../../shared/night";
import type { TavernAction, TavernSound } from "../tavernSound";
import type { TavernMotion } from "../tavernMotion";
import { Actor, costume, type TablePose } from "./actor";
import { disposeAssets } from "./batch";
import { IdentityCard, cardBack } from "./identityCard";
import { dealDuration, dealLandingMs, shuffleMs, type DealRound } from "./dealer";
import { PartyPieces } from "./party";
import { LIGHTS_MS, SEAL_MS, spreadAt, turnAt, TURN_MS, revealedAt } from "../../shared/dealClock";
import { phaseAge, reversedHand } from "../hand";
import { VoteLamps } from "./lamps";
import { Showdown } from "./showdown";
import { Ballots } from "./ballots";
import { TableBoard } from "./board";
import { Die } from "./die";
import { PiggyBank } from "./piggyBank";
import { nightReflections } from "./moonlight";
import { display, renderRatio, shadowSize, type Display } from "../display";
import { garnish, tumbler } from "./cellar";
import { openLedger } from "./ledger";
import { GlassTray, glassName } from "./serving";
import { reachAt } from "../../shared/glassSpot";
import { View } from "./camera";
import { makeHall, type HallParts } from "./room";
import "./world.css";

const pi = Math.PI;
const { clamp, lerp } = T.MathUtils;
const point = new T.Vector3();

/** Wires the world's interactions to the socket layer. */
export interface WorldHooks {
  head(pose: HeadPose): void;
  reading(open: boolean): void;
  finish(): void;
  choose(playerId: string): void;
  act(action: "peek" | "bow" | "rise" | "lower"): void;
  scene(op: SceneOp): void;
  draw(): void;
  fire(targetId: string): void;
  toast(message: string): void;
}

export interface BindInput {
  selected?: readonly string[];
  questIndex?: number;
  host: HTMLElement;
  stage: HTMLElement | null;
  me: string;
  players: PlayerPublic[];
  state?: PublicRoomState;
  priv?: PrivatePlayerState | null;
}

type Guest = {
  actor: Actor | AnimalActor;
  aura?: DrinkAura;
  remote?: { pose: HeadPose; at: number };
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
  card: IdentityCard;
  examinedAt?: number;
};

const FLAME_HEX: Record<Flame, number> = { red: 0xd8452f, blue: 0x4b9fe0, gold: 0xe9b949 };
const LIFT_MS = 760;
const NECK_KEY = "avalon-neck-movement";
const actions: Record<Fixture["kind"], [string,string]> = {
  window:["推开窗","关窗"], main:["开大灯","关大灯"], lantern:["点亮桌灯","熄灭桌灯"], door:["推开门","关门"],
};
// A tap on the physical bar can start the walk. Nothing floats over the view.
const barBounds = new T.Box3(new T.Vector3(BAR.west,0,BAR.back),new T.Vector3(BAR.east,BAR.top,BAR.front));
const cabinetBounds = new T.Box3(new T.Vector3(BAR.west,1.32,ROOM.north),new T.Vector3(BAR.east,5.3,ROOM.north+1.2));

/** Everything the world draws for one player's glass, and the little show after a sip. */
type BarTarget = {kind:"book";page:number} | {kind:"glass"} | {kind:"bottle";slot:number};
type Glass = {
  decorate:ReturnType<typeof garnish>;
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
  private animals = new OutfitLibrary();
  private neck = new HeadMotion();
  private headMenu = false;
  private neckButton?: HTMLButtonElement;
  private headPad?: HTMLElement;
  private gunHand = glove();
  private flare = muzzle();
  private holder?: string;
  private drawnAt = -Infinity;
  private wardrobe = new Map<Avatar, ReturnType<typeof costume>>();
  private guests = new Map<string, Guest>();
  private trophies?: PiggyBank;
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
  private maxEdge: number;
  private dpr = 0;
  private applied?: Display;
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
  private readonly party = new PartyPieces();
  private readonly ballots = new Ballots();
  private readonly lamps = new VoteLamps();
  private readonly showdown = new Showdown();
  private lightsFor = 0;
  private collection?: DealRound;
  private delivery?: DealRound;

  // Ritual, revolver and props
  private flames = new Map<string, T.Mesh>();
  private gun: T.Group;
  private gunBody = this.makeGun();
  private gunRequested = false;
  private pendingGun?: T.Group;
  private glasses = new Map<string, Glass>();
  private fx: { mesh: T.Mesh; until: number; from: T.Vector3; to: T.Vector3; start: number }[] = [];
  private flashes: { light: T.PointLight; until: number; power: number }[] = [];
  private shot?: Shot;
  private trail = new ShotTrail();
  private shotLabel?: HTMLElement;
  private shownResult = "";
  private crosshair?: HTMLElement;
  private prompt?: HTMLElement;
  private tray=new GlassTray(this.scene);
  private effects: Partial<Record<string, DrinkEffects>> = {};
  private cups: Partial<Record<string, CupState>> = {};
  private sceneSnapshot?: PublicRoomState["scene"];
  private byBar = false;
  private headingToBar = false;
  private fixtures = new Set(DEFAULT_FIXTURES);
  private active = (id:number) => this.fixtures.has(id);
  private nearby?: Fixture;
  private putButton?: HTMLButtonElement;
  private mixedRecipe?: number[];
  private mixedColor = 0xffffff;
  private disc: T.Mesh;
  private readonly board = new TableBoard();
  private readonly back = cardBack();
  private dealStart = -Infinity;
  private lastDealFrame = Infinity;
  private lean = 0;
  private stageRect?: DOMRect;
  hooks?: WorldHooks;

  constructor(private motionRef: TavernMotion, private fallback: () => void, canvas: HTMLCanvasElement, private sound: TavernSound) {
    try { this.neck.movementEnabled = localStorage.getItem(NECK_KEY) !== "off"; } catch { /* Use the default. */ }
    const context = canvas.getContext("webgl2");
    if (!context) throw Error("WebGL2 unavailable");
    this.gpu = new T.WebGLRenderer({ canvas, context, alpha: false, antialias: true });
    canvas.addEventListener("webglcontextlost", () => { if (!this.disposed) this.fallback(); });
    this.maxEdge = Math.min(this.gpu.capabilities.maxTextureSize, context.getParameter(context.MAX_RENDERBUFFER_SIZE));
    this.gpu.shadowMap.type = T.PCFShadowMap;
    this.gpu.outputColorSpace = T.SRGBColorSpace;
    this.gpu.toneMapping = T.ACESFilmicToneMapping;
    if (context.getExtension("EXT_color_buffer_float") || context.getExtension("EXT_color_buffer_half_float")) {
      this.scene.environment = nightReflections();
      this.scene.environmentIntensity = .45;
    }
    this.scene.background = new T.Color(0x0b1825);
    this.scene.fog = new T.FogExp2(0x172f43, .038);
    this.hall = makeHall(shadowSize(display, this.coarse) > 0);
    this.scene.add(this.hall.root);
    this.shade = contactShade();
    this.disc = this.makeFloorMarker();
    this.gun = new T.Group();
    this.gun.add(this.gunHand,this.flare,this.gunBody);
    this.flare.position.set(0,.035,.45);
    this.scene.add(this.trail.root, this.gun, this.disc, this.board.root, this.party.root, this.ballots.root, this.lamps.root, this.showdown.root);
    this.gun.visible = false;
    this.view = new View();
    this.view.canLook=()=>this.atChair() && !this.ledger?.open && !document.querySelector("dialog[open],.modal-overlay,.game-result-overlay");
    this.view.canWalk=()=>this.motionRef.roaming;
    this.view.onTap=(x,y)=>this.tap(x,y);
    this.view.onFloor = (x, z) => {
      if (this.view.roomView) this.view.setMode("seat");
      this.walkTo(x, z);
    };
    this.view.onAimDrag = (dx, dy) => { if (this.view.mode === "aim") this.view.nudgeAim(-dx * 2.1, -dy * 1.6); };
    this.bindKeys();
    this.frame = requestAnimationFrame(this.paint);
  }

  // ------------------------------------------------------------------ props

  private prepareGun(phase: PublicRoomState["phase"]) {
    if (!hasAnimalPack || this.gunRequested || phase === "lobby" || phase === "result") return;
    this.gunRequested = true;
    void this.animals.get("revolver").then(model => {
      if (!this.disposed && model.getObjectByProperty("isMesh", true)) this.pendingGun = model;
    }, () => { /* The built-in revolver is already in hand. */ });
  }

  private makeGun() {
    const group = new T.Group();
    const steel = new T.MeshStandardMaterial({ color: 0x78879a, emissive: 0x151b26, roughness: .29, metalness: .66 });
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
    add(cyl, brass, 0, .035, .417, .029, .036, .029, pi / 2);
    add(box, brass, 0, .06, .248, .026, .014, .31);
    add(cyl, steel, 0, .09, .24, .012, .02, .012);                   // front sight
    return group;
  }

  private makeFloorMarker() {
    const mesh = new T.Mesh(new T.RingGeometry(.14, .2, 28), new T.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: .55, side: T.DoubleSide, depthWrite: false }));
    mesh.rotation.x = -pi / 2;
    mesh.visible = false;
    return mesh;
  }

  private makeGlass(): Glass {
    const { root, liquid, mesh } = tumbler();
    root.visible = false;
    this.scene.add(root);
    return { root, liquid, mesh, decorate:garnish(root), sippedAt: -Infinity };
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
    if (echo.k === "fixture") {
      const f = FIXTURES[echo.id];
      if (!f || this.active(f.id) === echo.on) return;
      if (echo.on) this.fixtures.add(f.id);
      else this.fixtures.delete(f.id);
      const pos = this.motionRef.localPose ?? this.guests.get(this.me);
      const dist = pos ? Math.hypot(pos.x-f.x,pos.z-f.z) : 0;
      point.set(f.x,f.sill+f.height/2,f.z).project(this.view.camera);
      const opening = f.kind === "window" || f.kind === "door";
      if (opening && echo.on && echo.playerId === this.me && dist <= f.reach) this.view.lookOutside(f);
      this.sound.play(opening ? echo.on ? "open" : "close" : "switch", {
        pan: point.x, gain: 1/(1+.04*dist*dist), speed: f.kind === "door" ? 0 : 1,
      });
      return;
    }
    if(echo.k==="place" || echo.k==="collect"){
      if (echo.k==="place") {
        this.tray.place(echo.glass);
        delete this.cups[echo.playerId];
      } else {
        this.tray.take(echo.id);
        this.cups[echo.playerId]=echo.cup;
      }
      const glass=this.glasses.get(echo.playerId);
      if(glass)glass.sippedAt=-Infinity;
      if(echo.playerId===this.me)this.sound.play("clink");
      return;
    }
    if (echo.k === "cup") {
      const last = echo.cup?.mix.at(-1);
      if (mixing && last !== undefined) this.startPour(last, now);
      if (echo.cup) this.cups[echo.playerId] = echo.cup;
      else delete this.cups[echo.playerId];
      const glass = this.glasses.get(echo.playerId);
      if (glass) glass.sippedAt = -Infinity;
      if (mixing && this.lifting && echo.cup && !echo.cup.mix.length) this.leaveBar();
      if (mixing) this.lifting=false;
      return;
    }
    if (echo.k === "pour") {
      const partial = this.cups[echo.playerId]?.mix ?? [];
      this.cups[echo.playerId] = { mix: [...partial, echo.pour].slice(-MEASURES), left: 0 };
      if (mixing) this.startPour(echo.pour, now);
      return;
    }
    if (echo.k === "sip") {
      this.effects[echo.playerId] = echo.effects;
      const seal=this.cups[echo.playerId]?.seal;
      if (!echo.left) delete this.cups[echo.playerId];
      else this.cups[echo.playerId] = {mix:echo.mix,left:echo.left,seal};
      const glass = this.glassOf(echo.playerId);
      glass.sippedAt = now;
      if (echo.playerId===this.me) {
        this.motionRef.setEffects(echo.effects);
        this.sound.play("clink",{gain:.6});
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
    this.board.root.visible = this.party.root.visible = this.ballots.root.visible = this.lamps.root.visible = this.showdown.root.visible = false;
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
      this.fixtures = new Set(data.state.scene?.fixtures ?? DEFAULT_FIXTURES);
      this.cups = { ...data.state.scene?.cups };
      this.effects = { ...data.state.scene?.effects };
      this.tray.sync(data.state.scene?.placed);
    }
    if (!element || !element.offsetWidth) {
      room.removeAttribute("data-world");
      this.hideCard();
      this.ledger?.close();
      this.placing=false;this.errand=undefined;
      this.sound.stopWind();
      this.stage = undefined;
      this.view.dispose();
      return;
    }
    this.stage = element;
    this.neckButton = element.querySelector<HTMLButtonElement>("[data-neck=menu]") ?? undefined;
    this.headPad = element.querySelector<HTMLElement>(".head-pad") ?? undefined;
    if (this.neckButton) this.neckButton.onclick = () => {
      if (this.atChair()) this.headMenu = !this.headMenu;
    };
    const toggle = this.headPad?.querySelector<HTMLButtonElement>("[data-neck=toggle]");
    if (toggle) {
      this.syncNeckControls(toggle);
      toggle.onclick = () => {
        if (!this.atChair()) return;
        this.neck.movementEnabled = !this.neck.movementEnabled;
        this.syncNeckControls(toggle);
        try { localStorage.setItem(NECK_KEY, this.neck.movementEnabled ? "on" : "off"); } catch { /* Session only. */ }
      };
    }
    this.center = element.querySelector<HTMLElement>(".inn-center") ?? undefined;
    if (host.firstChild !== this.gpu.domElement) host.replaceChildren(this.gpu.domElement);
    this.seats = Array.from(element.querySelectorAll<HTMLElement>(".inn-seat"));
    const tools = element.parentElement?.querySelector(".inn-interact") ?? element;
    if (!this.prompt || !tools.contains(this.prompt)) {
      this.prompt = document.createElement("button");
      this.prompt.className = "inn-use";
      this.prompt.setAttribute("type", "button");
      this.prompt.addEventListener("click", () => {
        if (this.view.mode === "aim") this.fire();
        else this.use();
      });
      tools.appendChild(this.prompt);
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
    const track = room.querySelector(".quest-track");
    const selectedQuest = track ? Array.from(track.children).findIndex(el => el.hasAttribute("aria-current")) : -1;
    const quest = data.questIndex ?? (selectedQuest < 0 ? undefined : selectedQuest);
    this.board.sync(data.state, myId, [], quest);
    this.party.sync(data.state, myId, data.selected ?? [], quest);
    this.lamps.sync(data.state, data.priv, myId);
    const reversed = data.state?.phase === "mission" && reversedHand(data.state.phaseId,myId);
    this.ballots.sync(data.state, data.priv, myId, reversed);
    this.view.drafting = data.state?.phase === "team" && !!data.priv?.canPropose;
    this.view.setSeat(Math.max(0, roster.findIndex(player => player.id === myId)), count);
    this.view.bind(element);
    const leave = tools.querySelector<HTMLButtonElement>("[data-leave-counter]");
    if (leave) leave.onclick = () => this.leaveBar();
    this.putButton = tools.querySelector<HTMLButtonElement>("[data-put]") ?? undefined;
    if (this.putButton) this.putButton.onclick = () => this.putGlass();
    if (this.motionRef.world !== this.view) this.motionRef.world = this.view;
    this.motionRef.setEffects(this.effects[myId]);
    this.motionRef.onSelf = () => this.followSelf();
    room.dataset.world = "3d";
    const phase = data.state?.phase ?? "";
    if (phase === "result" && (!this.previousPhase || data.state?.recovery) && data.state) this.shownResult = data.state.phaseId;
    if (phase !== this.previousPhase) {
      if (phase) this.prepareGun(phase);
      // A new observer or a player reconnecting mid-hand joins the current table.
      // No private submission ever changes the order in which the host visits seats.
      const animate = !!this.previousPhase && !this.reduced && !data.state?.recovery;
      const seats = (team?: readonly string[]) => roster.flatMap((p,i) => !team || team.includes(p.id) ? [i] : []);
      const opening = data.state?.night?.step === "peek" && !data.state.night.done.includes(myId);
      const last = data.state?.history.at(-1);
      this.lightsFor = (phase === "mission" || phase === "proposalResult") && last?.type === "vote" && !last.forced ? LIGHTS_MS : 0;
      this.collection = phase === "missionResult" && last?.cards?.length
        ? { seats: seats(last.team), collect: true } : undefined;
      this.delivery = phase === "mission" ? { seats: seats(data.state?.proposal ?? []) } : undefined;
      const timed = !!(this.collection || this.delivery || this.lightsFor);
      const age = timed && data.state ? phaseAge(data.state) : 0;
      this.dealStart = (animate && opening || timed && !data.state?.recovery) && !this.reduced
        ? performance.now() - age : -Infinity;
      this.lastDealFrame = age;
      if (phase === "vote") this.sound.play("switch", {gain:.48});
      if (this.lightsFor && age < 250) this.sound.play("switch", {gain:.84});
      this.previousPhase = phase;
      this.lean = 0;
      for (const g of this.guests.values()) g.examinedAt = undefined;
      // Back to your own chair at the start of a round and when it ends, so the card is flipped at the seat.
      this.closeCard();
      this.ledger?.close();
      this.placing=false;this.errand=undefined;
      if (phase !== "result") this.clearShot();
      if (phase === "lobby" || phase === "reveal" || phase === "result" || (data.state && mustSit(data.state.phase))) {
        if (!(phase==="result" && this.view.mode==="aim")) {
          this.view.setMode("seat");
          this.view.reset();
        }
      }
      if (!this.motionRef.roaming) {
        if (phase === "team" && data.priv?.canPropose) this.view.raise(true);
        if (phase === "vote" || phase === "mission") this.view.reset();
      }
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
    if (!this.trophies && players.some(player => player.record)) {
      this.trophies = new PiggyBank();
      this.scene.add(this.trophies.root);
    }
    for (const [id, guest] of this.guests) {
      const player = players.find(p => p.id === id);
      const avatar = visibleOutfit(player?.avatar,player?.position);
      if (!player || avatar !== guest.avatar) this.removeGuest(id, guest);
    }
    players.forEach((player, i) => {
      const spot = seatSpot(i, count || players.length);
      let guest = this.guests.get(player.id);
      if (!guest) {
        const avatar = visibleOutfit(player.avatar,player.position);
        let actor:Actor | AnimalActor;
        if (isAnimal(avatar)) {
          actor = new AnimalActor(this.animals,avatar,shadowSize(display,this.coarse)>0);
        } else {
          if (!this.wardrobe.has(avatar)) this.wardrobe.set(avatar,costume(avatar));
          actor = new Actor(this.wardrobe.get(avatar)!,true);
        }
        const card = new IdentityCard(this.back);
        guest = {
          actor, avatar, shadow: this.shade.clone(), die: new Die(),
          angle: spot.angle, yaw: -spot.angle, seated: true, step: 0, lift: 0, speed: 0,
          x: spot.x, z: spot.z, y: 0, card,
        };
        actor.root.traverse(node => { if (node instanceof T.Mesh) node.castShadow = true; });
        this.guests.set(player.id, guest);
        this.scene.add(actor.root, guest.shadow, guest.die.root);
        this.scene.add(card.root);
      }
      guest.actor.fitSeat(count);
      guest.angle = spot.angle;
      guest.card.seat(spot.angle);
      if (player.id !== this.me || !this.priv?.role || this.priv.playerId !== this.me || this.state?.recovery) guest.card.conceal();
    });
  }

  private removeGuest(id: string, guest: Guest) {
    this.scene.remove(guest.actor.root, guest.shadow, guest.die.root, guest.card.root);
    guest.aura?.dispose();
    guest.actor.dispose();
    guest.card.detachBack();
    const glass = this.glasses.get(id), flame = this.flames.get(id);
    disposeAssets(guest.die.root, guest.card.root, ...glass ? [glass.root] : [], ...flame ? [flame] : []);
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
    const holder = state?.phase === "assassin" && !state.recovery ? gun?.holder : undefined;
    if (holder && holder !== this.holder) {
      this.drawnAt = performance.now();
      this.sound.play("cock");
      if (holder !== me) this.view.raise(true);
    }
    this.holder = holder;
    this.stage?.toggleAttribute("data-watch-gun", !!holder && holder !== me);
    this.buildFlames(state, priv);
    this.updateNightManners();

    // The shot plays once when the result arrives.
    if (state?.phase === "result" && state.phaseId !== this.shownResult && !state.recovery) {
      this.shownResult = state.phaseId;
      this.playShot(state);
    }
    if ((!armed || state?.phase !== "assassin") && this.view.mode === "aim" && !this.shot) this.view.setMode("seat");
    if (this.view.mode === "aim" && this.crosshair && !this.shot) this.crosshair.hidden = false;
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
        const r = TABLE.radius - .53;
        mesh.position.set(r * Math.sin(guest.angle), TABLE.top + .34, -r * Math.cos(guest.angle));
      }
      mesh.visible = true;
    }
  }

  private updateNightManners() {
    const night = this.state?.night, priv = this.priv;
    if (!night) { for (const g of this.guests.values()) g.actor.manner(); return; }
    for (const [id, guest] of this.guests) {
      let style: TablePose | undefined;
      if (night.step === "peek") {
        if (night.done.includes(id)) guest.examinedAt ??= performance.now();
        // Acting on a card only begins once it has reached that seat.
        continue;
      }
      else if (night.step === "bow") style = night.done.includes(id) ? "bow" : undefined;
      else if (night.step !== "dawn") {
        if (night.looking && priv?.night?.flame && this.flames.has(id)) style = "raise";
        else if (night.step === "together") style = night.done.includes(id) ? "raise" : "bow";
        else if (id === this.me) style = priv?.night?.raised ? "raise" : "bow";
        else style = "bow";
      }
      guest.actor.manner(style);
    }
  }

  /** How long the shot cinematic still needs before a result card should cover the table. */
  resultHoldMs(): number {
    return this.shot ? Math.max(0, SHOT_MS - (performance.now() - this.shot.start)) : 0;
  }

  private playShot(state: PublicRoomState) {
    const cast = shotCast(state);
    if (!cast || !state.tableRules || !this.guests.has(cast.shooter) || !this.guests.has(cast.victim)) return;
    const start = performance.now();
    this.shot = { start, ...cast };
    if (!Number.isFinite(this.drawnAt)) this.drawnAt = start;
    this.view.setMode("seat");
    this.view.raise(true);
  }

  private clearShot() {
    this.shot = undefined;
    this.trail.root.visible = false;
    this.shotLabel?.remove();
    this.shotLabel = undefined;
    this.stage?.removeAttribute("data-shot");
  }

  private holderWatching() {
    return !!this.holder && this.holder !== this.me && this.view.mode === "overview";
  }

  private tickShot(now: number) {
    const shot = this.shot;
    const shooterId = shot?.shooter ?? this.holder;
    const shooter = shooterId && this.guests.get(shooterId);
    if (!shooter || !this.stage) return;
    const camera = this.view.camera;
    if (!shot) {
      if (this.holderWatching()) {
        shotCamera(camera, shooter, undefined, 0, this.width, this.height);
      }
      return;
    }
    const age = now - shot.start;
    const victim = this.guests.get(shot.victim);
    if (!victim) return;
    const close = this.reduced ? 0 : T.MathUtils.smoothstep(age - shot.impact, 260, 1370);
    shotCamera(camera, shooter, victim, close, this.width, this.height);
    if (age >= shot.impact) {
      victim.actor.manner("slump");
      if (!shot.struck) {
        shot.struck = true;
        this.play(shot.victim, "land");
      }
    }
    const stage = shot.struck ? "hit" : age >= FIRE_MS ? "trail" : "aim";
    if (!this.shotLabel || this.shotLabel.parentElement !== this.stage) {
      this.shotLabel = document.createElement("span");
      this.shotLabel.className = "shot-caption";
      this.shotLabel.setAttribute("role", "status");
      this.stage.append(this.shotLabel);
    }
    if (this.stage.dataset.shot !== stage || !this.shotLabel.textContent) {
      this.stage.dataset.shot = stage;
      const name = (id: string) => this.state?.players.find(p => p.id === id)?.name ?? "";
      this.shotLabel.textContent = !shot.struck ? name(shot.shooter) + " · 持枪"
        : shot.backfire ? "炸膛 · " + name(shot.shooter) + " 倒下"
        : name(shot.shooter) + "  →  " + name(shot.victim) + " · 命中";
    }
  }

  private walkTo(x: number, z: number) {
    if (!this.motionRef?.roaming || this.state?.phase && mustSit(this.state.phase)) return;
    this.headingToBar = false;
    this.errand=undefined;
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
  head({playerId, pose}: HeadEvent) {
    const guest = this.guests.get(playerId);
    if (guest && playerId !== this.me && this.social())
      guest.remote = {pose, at:performance.now()};
  }

  private social() {
    // Keep both voting lamps and mission cards clear, even for poses held before the deal.
    return !!this.state && !this.state.recovery && !this.state.night && headAllowed(this.state.phase) &&
      !this.view.dealing && !this.view.mission && !this.view.ballot;
  }

  private atChair() {
    return this.social() && !this.motionRef.roaming && this.view.raisable() && !this.cardOpen && !this.view.peek && !this.placing;
  }

  private syncNeckControls(toggle: HTMLButtonElement) {
    const enabled = this.neck.movementEnabled;
    toggle.setAttribute("aria-pressed", String(enabled));
    toggle.querySelector("span")!.textContent = enabled ? "开" : "关";
    this.headPad?.querySelectorAll<HTMLButtonElement>("button[data-neck]").forEach(button => {
      const code = button.dataset.neck!;
      button.disabled = this.neck.blocked(code) || (!enabled && code === "KeyR");
    });
  }

  private headKey(code:string, source = code) {
    if (code === "KeyV") {
      if (this.view.raised) this.view.raise(false);
      this.headMenu = false;
      if (this.view.looking) this.view.releaseLook();
      else this.view.lockLook();
      return true;
    }
    if (code === "KeyR") this.view.reset();
    return this.neck.press(code, performance.now(), source);
  }

  private tickHeads(now:number, dt:number) {
    const active = this.atChair();
    const expanded = active && this.headMenu;
    if (this.neckButton) {
      if (this.neckButton.hidden === active) this.neckButton.hidden = !active;
      if (this.neckButton.getAttribute("aria-expanded") !== String(expanded))
        this.neckButton.setAttribute("aria-expanded",String(expanded));
    }
    if (this.headPad && this.headPad.hidden === expanded) this.headPad.hidden = !expanded;
    if (!active) {
      this.neck.reset();
      this.headMenu = false;
      this.view.head = undefined;
    } else {
      const {yaw,pitch} = this.view.gaze;
      this.view.head = this.neck.update(dt,now,yaw,pitch);
      const packet = this.neck.packet(now);
      if (packet) this.hooks?.head(packet);
    }
    if (this.view.looking) {
      if (!this.view.canLook?.() || this.view.raised) this.view.releaseLook();
      else if (this.stage && !this.stage.dataset.looking) this.stage.dataset.looking="locked";
    }
  }

  private bindKeys() {
    const signal = this.keys.signal;
    window.addEventListener("blur", () => { this.hideCard(); this.neck.blur(); }, {signal});
    window.addEventListener("keyup",e=>this.neck.release(e.code),{signal});
    for (const type of ["pointerup","pointercancel"] as const) {
      window.addEventListener(type,e=>this.neck.release(String(e.pointerId)),{signal,capture:true});
    }
    window.addEventListener("focusin",e=>{ if (this.typing(e.target)) this.neck.blur(); },{signal});
    document.addEventListener("visibilitychange", () => { if (document.hidden) this.hideCard(); }, { signal });

    window.addEventListener("keydown", event => this.onKey(event), { signal, capture: true });
    window.addEventListener("pointerdown", event => this.onPointer(event), { signal, capture: true });
    window.addEventListener("pointermove", event => {
      if (this.disposed || !this.stage?.isConnected) return;
      this.pointer = { x: event.clientX, y: event.clientY };
    }, { signal, passive: true });
  }

  private typing(target: EventTarget | null) {
    return target instanceof Element && !!target.closest("input,textarea,select,[contenteditable=true]");
  }

  private onKey(event: KeyboardEvent) {
    if (this.disposed || !this.stage?.isConnected || this.typing(event.target) ||
        event.altKey || event.metaKey || event.ctrlKey || event.isComposing || document.querySelector("dialog[open],.modal-overlay,.game-result-overlay")) return;
    const mode = this.view.mode;
    if (this.ledger?.open)return;
    const key = event.code;
    if (this.atChair() && (event.repeat ? /^(Key[WASDROV]|Arrow(Left|Right|Up|Down)|Digit[1-4])$/.test(key) : this.headKey(key))) {
      event.preventDefault();
      return;
    }
    if (key === "Escape" && this.cardOpen) { this.hooks?.finish(); event.preventDefault(); return; }
    if (this.view.lookout && key === "Escape") { this.view.lookOutside(); event.preventDefault(); return; }
    if(this.placing && key==="Escape"){this.placing=false;event.preventDefault();return;}
    if (mode === "mix" && key === "Escape") {
      this.leaveBar();
      event.preventDefault();
      return;
    }
    if (mode==="mix" && key.startsWith("Arrow")) {
      if (key==="ArrowUp" || key==="ArrowDown") this.view.mixPitch=clamp(this.view.mixPitch+(key==="ArrowUp"?.32:-.32),-.78,2.68);
      else this.view.mixTurn=clamp(this.view.mixTurn+(key==="ArrowLeft"?-.31:.31),-7.2,4.2);
      this.pointer=undefined;
      event.preventDefault();return;
    }
    if (key === "KeyF" && mode !== "mix" && !this.view.dealing && !this.view.peek) {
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
        if (night.step === "peek") this.revealCard();
        else if (night.step === "bow" && !night.done.includes(this.me)) this.hooks?.act("bow");
        else if (priv?.raised) this.hooks?.act("lower");
        else if (priv?.called && !night.looking && night.step !== "dawn") this.hooks?.act("rise");
      }
    } else if (this.cardTarget()) {
      if (!event.repeat) this.revealCard();
    } else return;
    event.preventDefault();
  }

  private cardOpen = false;
  private cardSince = 0;
  private hideCard() {
    this.closeCard();
    this.lean = this.view.peek = 0;
  }

  closeCard() {
    if (!this.cardOpen) return;
    this.cardOpen = false;
    this.hooks?.reading(false);
  }

  revealCard() {
    if (!this.stage?.isConnected || this.view.dealing || !this.priv?.role || this.priv.playerId !== this.me || this.state?.recovery || this.motionRef.roaming) return false;
    if (this.view.mode === "overview") this.view.reset();
    if (!this.cardTarget()) return false;
    if (this.cardOpen) this.hooks?.finish();
    else {
      this.cardSince = performance.now();
      this.view.releaseLook();
      this.cardOpen = true;
      this.hooks?.reading(true);
    }
    return true;
  }

  private onPointer(event: PointerEvent) {
    if (this.disposed || !this.stage?.isConnected || !(event.target instanceof Element)) return;
    if (this.view.looking) return;
    const neck = event.target.closest<HTMLElement>("[data-neck]")?.dataset.neck;
    if (event.button === 0 && this.stage.contains(event.target) && this.atChair() && neck && this.headKey(neck,String(event.pointerId))) {
      event.preventDefault();
      return;
    }
    if (event.button === 0 && event.target.closest("[data-camera=reset]") && this.atChair()) {
      this.neck.press("KeyR",performance.now(),String(event.pointerId));
    }
    if (event.button !== 0 || !this.stage.contains(event.target) || event.target.closest("button,[data-camera],.player-card[role=button]")) return;
    if (this.view.mode === "aim") return;
    if (this.view.mode === "mix" || this.placing) return;
    // A press on your own card on the table lifts it.
    const guest = this.guests.get(this.me);
    if (!guest || !this.cardTarget() || !guest.card.root.visible || this.view.dealing) return;
    if (this.view.pick(event.clientX,event.clientY,[guest.card.root])) {
      this.revealCard();
      event.preventDefault(); event.stopPropagation();
    }
  }

  private cardTarget() {
    const state = this.state;
    return !!state && !state.recovery && !!this.priv?.role && this.priv.playerId === this.me && this.view.mode === "seat" &&
      !this.motionRef.roaming && (state.night ? !state.night.paused && (["peek","bow"].includes(state.night.step) && !state.night.done.includes(this.me)) :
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
    if (!this.motionRef.roaming || !this.state || this.state.recovery || mustSit(this.state.phase)) return;
    if (this.byBar) return this.enterBar();
    if (this.view.mode === "overview") this.view.setMode("seat");
    this.walkTo(SPOTS.mix.x, SPOTS.mix.z + .37);
    this.headingToBar = !!this.motionRef.destination;
  }

  private enterBar() {
    this.headingToBar = this.placing = false;
    this.view.setMode("mix");
    this.pointer=undefined;
  }

  private putGlass() {
    const counter=this.hall.counter;
    if (this.view.mode === "mix") {
      if (counter.busy) return;
      if (counter.selected>=0) { counter.putBack(performance.now());this.sound.play("clink"); }
      else if (this.cups[this.me]) this.hooks?.scene({ op: "put" });
      return;
    }
    this.view.lookOutside();
    this.placing=!this.placing;
    this.errand=undefined;
  }

  private startPour(index: number, now: number) {
    this.hall.counter.pour(index, now);
    this.sound.play("pour");
  }

  private leaveBar() {
    this.lifting=false;
    if (this.cups[this.me]) this.sound.play("clink");
    this.ledger?.close();
    this.hall.counter.reset();
    this.view.setMode(this.motionRef.roaming ? "follow" : "seat");
    if (this.view.mode === "follow") this.view.yaw = Math.PI - .33;
  }

  private use() {
    if (this.view.mode === "aim" || !this.state || this.state.recovery || mustSit(this.state.phase)) return;
    const counter = this.hall.counter;
    if (this.view.mode === "mix") {
      if (counter.busy) return;
      if (this.cups[this.me]?.left) this.leaveBar();
      else if (counter.selected >= 0) this.pour(counter.selected);
      else if (this.aiming?.kind==="book" || this.aiming?.kind==="bottle") this.handleBar(this.aiming);
      else this.lift();
    } else if(this.placing) this.placing=false;
    else if (this.nearby && (this.cups[this.me] || !this.withinReach())) this.toggleFixture(this.nearby);
    else if (this.cups[this.me]?.left) this.sip();
    else {
      const g=!this.cups[this.me] && this.withinReach();
      if (g)this.hooks?.scene({op:"collect",id:g.id});
      else if (this.byBar) this.enterBar();
    }
  }

  private toggleFixture(f: Fixture) {
    const pos = this.motionRef.localPose;
    if (this.view.mode !== "follow" || !pos || !canReachFixture(f.id,pos.x,pos.z)) return;
    this.hooks?.scene({op:"fixture", id:f.id, on:!this.active(f.id)});
  }

  private lift(){
    if (this.cups[this.me]) this.leaveBar();
    else {
      this.lifting=true;
      this.hooks?.scene({op:"glass"});
    }
  }

  private barTarget(x:number,y:number):BarTarget|undefined {
    const counter=this.hall.counter;
    point.copy(counter.glass.root.position);
    point.y+=.17;
    point.project(this.view.camera);
    if (point.z<1 && (Math.hypot(x-(point.x+1)*this.width*.5,y-(1-point.y)*this.height*.5)<26 ||
        this.view.pick(x,y,[counter.glass.root])))return {kind:"glass"};
    // The books and bottle fronts have a common picking plane, with a little
    // tolerance between bottles for thumbs. Do not raycast 130 meshes per frame.
    const ray=this.barRay;
    ray.setFromCamera(this.ndc(x,y),this.view.camera);
    const z=counter.shelves.slots[0].position.z+.11;
    const d=(z-ray.ray.origin.z)/ray.ray.direction.z;
    if (!(d>0))return;
    ray.ray.at(d,point);
    if (Math.abs(point.x)<.76 && point.y>2.28 && point.y<3.1) {
      const book=this.view.pick(x,y,[counter.shelves.books]);
      if(book)return {kind:"book",page:clamp(Math.round(book.point.x/.235+2.5),0,5)};
    }
    let best=.181,slot=-1;
    for(const [i,b] of counter.shelves.slots.entries()){
      if (i===counter.selectedSlot || Math.abs(b.position.x-point.x)>.45)continue;
      const t=(b.position.z+.055-ray.ray.origin.z)/ray.ray.direction.z;
      const dy=ray.ray.origin.y+ray.ray.direction.y*t-b.position.y;
      const dx=Math.abs(ray.ray.origin.x+ray.ray.direction.x*t-b.position.x);
      if (dy>-.02 && dy<b.matrix.elements[5]*.81 && dx<best){best=dx;slot=i;}
    }
    if(slot>=0)return {kind:"bottle",slot};
  }

  private handleBar(target?:BarTarget){
    const c=this.hall.counter;
    if (c.busy)return;
    if (this.cups[this.me]?.left) {this.leaveBar();return}
    if (target?.kind==="book"){
      if(!this.ledger?.open)this.ledger=openLedger(target.page,()=>this.sound.play("pick",{gain:.44}));
    } else if (target?.kind==="glass"){
      if (c.selected>=0 && !this.cups[this.me]?.left) this.pour(c.selected);
      else this.lift();
    } else if(target?.kind==="bottle" && !this.cups[this.me]?.left){
      if(c.select(target.slot))this.sound.play("pick");
      this.view.centerBar();
    } else if(c.selected>=0) this.putGlass();
    else this.view.centerBar();
  }

  private withinReach(){
    const sim=this.motionRef.localPose??this.guests.get(this.me);
    return sim && this.tray.nearest(sim.x,sim.z);
  }

  private ndc(x:number,y:number){return new T.Vector2(x/this.width*2-1,1-y/this.height*2)}
  private tap(x:number,y:number) {
    if (!this.state || this.state.recovery || this.view.peek || this.view.dealing || this.view.mode === "aim") return false;
    const ndc=this.ndc(x,y);
    const ray = new T.Raycaster();
    ray.setFromCamera(ndc,this.view.camera);
    if (this.view.raisable() && !this.view.roomView && !this.placing && !this.view.lookout) {
      if (this.state.phase === "team" && this.priv?.canPropose) {
        const choice = this.party.pick(ray);
        if (choice) { this.sound.play("pick"); this.hooks?.choose(choice); return true; }
      }
      const decision = this.lamps.pick(ray) ?? this.ballots.pick(ray);
      if (decision) {
        const button = this.host?.parentElement?.querySelector<HTMLButtonElement>(`[data-action="${decision}"]:enabled`);
        if (button) { button.click(); return true; }
      }
      const quest = this.board.questAt(ray);
      if (quest !== undefined) {
        const button = this.host?.parentElement?.querySelector<HTMLButtonElement>(
          `button[data-quest-index="${quest}"]:enabled,button[data-quest-detail="${quest}"]:enabled`
        );
        if (button) { button.click(); return true; }
      }
    }
    if (mustSit(this.state.phase)) return false;
    if (this.view.mode==="mix") {
      const held=this.hall.counter.inHand;
      if (held && this.view.pick(x,y,[held]))this.putGlass();
      else this.handleBar(this.barTarget(x,y));
      return true;
    }
    if (this.placing) {
      const spot=this.tray.target(this.view.camera,ndc);
      if(spot) this.reach(spot.x,spot.z,{op:"place",x:spot.x,z:spot.z});
      return true;
    }
    const g=!this.cups[this.me] && this.tray.at(this.view.camera,ndc);
    if (g) {
      this.reach(g.x,g.z,{op:"collect",id:g.id});
      return true;
    }
    if (this.state.phase === "result") return false;
    if (this.view.lookout) {
      this.view.lookOutside();
      return true;
    }
    const pos = this.motionRef.localPose;
    if (this.view.mode === "follow" && pos) {
      for (const f of FIXTURES) {
        if (!canReachFixture(f.id,pos.x,pos.z)) continue;
        const w = f.width/2+.12, side = Math.abs(f.rotation) === pi/2;
        const dx = side ? .24 : w, dz = side ? w : f.kind === "lantern" ? w : .24;
        if (ray.ray.intersectsBox(new T.Box3(
          new T.Vector3(f.x-dx,f.sill-.08,f.z-dz),new T.Vector3(f.x+dx,f.sill+f.height+.08,f.z+dz),
        ))) {
          this.toggleFixture(f);
          return true;
        }
      }
    }
    if (this.motionRef.roaming && (ray.ray.intersectsBox(barBounds) || ray.ray.intersectsBox(cabinetBounds))) {
      this.goToBar();
      return true;
    }
    return false;
  }
  private reach(x:number,z:number,op:SceneOp) {
    const sim=this.motionRef.localPose??this.guests.get(this.me);
    if(!sim)return;
    this.placing=false;
    if (Math.hypot(sim.x-x,sim.z-z)<=reachAt(x,z)) this.hooks?.scene(op);
    else {
      if(this.view.mode==="overview")this.view.setMode("seat");
      this.walkTo(x,z);
      if (this.motionRef.destination)this.errand={x,z,op};
    }
  }

  private pour(pour: number) {
    if (this.cups[this.me]?.left)return;
    const now = performance.now();
    if (now - this.lastPourSent < SCENE_COOLDOWN_MS + 40) return;
    this.lastPourSent = now;
    this.view.centerBar();
    this.hooks?.scene({ op: "pour", pour });
  }

  private aiming?:BarTarget;
  private barRay=new T.Raycaster();
  private ledger?:HTMLDialogElement;
  private lifting=false;
  private placing=false;
  private errand?:{ x:number; z:number; op:SceneOp };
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
    const changed = display.profile !== this.applied?.profile;
    if (this.applied !== display) {
      this.gpu.toneMappingExposure = 1.04 * display.brightness / 100;
      if (changed || this.applied?.shadows !== display.shadows) {
        const size = Math.min(this.maxEdge, shadowSize(display, this.coarse));
        const filter = { low: 2, auto: 4, high: 8, ultra: 16 }[display.profile];
        this.gpu.shadowMap.enabled = size > 0;
        this.hall.setQuality(size, Math.min(filter, this.gpu.capabilities.getMaxAnisotropy()), display.profile === "low");
      }
      this.applied = display;
    }
    if (changed || this.dpr !== devicePixelRatio || this.width !== innerWidth || this.height !== innerHeight) {
      this.width = innerWidth; this.height = innerHeight;
      this.dpr = devicePixelRatio;
      const ratio = renderRatio(display.profile, this.coarse, this.width, this.height, this.dpr, this.maxEdge);
      this.maxRatio = ratio;
      this.sampleFrames = this.sampleDuration = 0;
      this.gpu.setDrawingBufferSize(this.width, this.height, ratio);
    }
    // Scale the render buffer down on slow devices without changing physics or pointer coordinates.
    const elapsed = now - this.last;
    if (display.profile === "auto" && elapsed > 14 && elapsed < 500) {
      this.sampleFrames++;
      this.sampleDuration += elapsed;
    }
    if (this.sampleFrames >= 45) {
      const mean = this.sampleDuration / this.sampleFrames;
      const ratio = this.gpu.getPixelRatio();
      const target = this.coarse || this.inFoyer ? 33 : 20;
      const scale = mean > target * 1.5 ? .83 : mean < target * 1.04 ? 1.09 : 1;
      const next = clamp(ratio * scale, Math.min(this.maxRatio, 1.05), this.maxRatio);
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
      const distance = 8.75;
      camera.position.set(distance * Math.sin(angle), 3.48, distance * Math.cos(angle));
      camera.fov = T.MathUtils.radToDeg(2 * Math.atan(.5 / Math.min(1.09, aspect * 1.15)));
      camera.aspect = aspect;
      camera.lookAt(0, aspect < .61 ? 1.45 : aspect < .92 ? .85 : 1.53, 0);
      camera.updateProjectionMatrix();
      this.hall.update(now, dt, false, this.active);
      this.gpu.render(this.scene, camera);
      return;
    }
    this.followSelf();
    const opening=this.view.lookout, pos=this.motionRef.localPose;
    if (opening && (!this.active(opening.id) || !pos || !pos.grounded ||
        Math.hypot(pos.vx,pos.vz)>.45 || !canReachFixture(opening.id,pos.x,pos.z))) this.view.lookOutside();
    this.view.serve=!!this.cups[this.me]?.left && !this.hall.counter.busy;
    this.tickCards(now, elapsed);
    this.tickHeads(now,dt);
    this.view.update(rect, mine?.actor.root.position, clamp(elapsed * .001, .001, .4), this.width, this.height);
    // From above the table the camera rises through the roof; the beams and chandelier would fill the view.
    this.hall.sky.visible = !this.view.dealing?.lights && this.view.elevation < .24 && camera.position.y < ROOM.height - .25;
    const offsetX = this.width * .5 - rect.x, offsetY = this.height * .5 - rect.y;

    this.hall.update(now, dt, this.view.mode === "mix", this.active);
    this.tickProps(now, dt);
    this.tickShot(now);

    // Where the local player is allowed to stand decides what the camera is doing.
    if (mustSit(this.state?.phase ?? "lobby") && this.view.mode === "follow") this.view.setMode("seat");
    const localSeat = !this.shot && !this.holderWatching() && !this.view.dealing && (this.view.mode === "seat" || this.view.mode === "aim" || this.view.mode === "mix" ||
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
      const flying = roaming && !!pose?.flying;
      const hover = flying && !this.reduced ? .088 * Math.sin(now * .0036 + guest.angle) : 0;
      const remoteHeight = flying ? FLIGHT_HEIGHT : ground + JUMP_HEIGHT * jump;
      const hopY = roaming ? (id === this.me ? guest.y : remoteHeight) + hover : 0;
      const ease = id !== this.me && (flying || guest.lift > ground + JUMP_HEIGHT) ? 7 : 30;
      guest.lift = roaming ? lerp(guest.lift, hopY, 1 - Math.exp(-dt * ease)) : 0;
      const root = guest.actor.root;
      root.position.set(guest.x, guest.lift, guest.z);
      root.visible = this.view.mode !== "mix" && !(id === this.me && (localSeat || this.view.lookout || (this.view.drafting && this.view.mode === "overview" && !roaming && !this.view.roomView)));
      if ((this.shot || this.holderWatching()) && id !== (this.shot?.shooter ?? this.holder) && id !== this.shot?.victim) {
        // Keep near-side heads from blocking the reverse angle.
        const depth = -point.set(guest.x, 2, guest.z).applyMatrix4(camera.matrixWorldInverse).z;
        if (depth < 3.7) root.visible = false;
      }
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
      guest.shadow.scale.setScalar(.95 - jump * .25 - (flying ? .38 : 0));
      const seatEl = this.seats[this.guestIndex(id)];
      const selected = seatEl?.firstElementChild?.classList.contains("selected");
      const since = now - (this.glasses.get(id)?.sippedAt ?? -Infinity);
      guest.actor.sip = Math.sin(pi * clamp(since / 860, 0, 1));
      guest.actor.carrying = !!this.cups[id] || since < 850;
      this.drawCard(id, guest, now);
      if (!this.social() || roaming || (guest.remote && now-guest.remote.at > 2500)) guest.remote = undefined;
      const head = id === this.me ? this.view.head : guest.remote?.pose;
      guest.actor.aiming = id === (this.shot?.shooter ?? this.holder)
        ? T.MathUtils.smoothstep(now-this.drawnAt,0,420) * (1-T.MathUtils.smoothstep(now-(this.shot?.start ?? Infinity),FIRE_MS + 280,FIRE_MS + 870)) : 0;
      if (guest.actor instanceof AnimalActor) guest.actor.gripping=this.state?.night?.step==="peek" && guest.examinedAt!==undefined ? .47 : 0;
      guest.actor.animate(now, dt, this.guestIndex(id), !roaming, guest.yaw, roaming && !flying ? guest.speed : 0, flying ? .39 + hover * .7 : roaming ? jump : 0, Number(selected || seatEl?.matches(":hover")), head, id === this.me);
      // Recoil first, then fold sideways over the chair on the impact beat.
      const fall = this.shot?.victim === id ? now - this.shot.start - this.shot.impact : -1;
      const slump = T.MathUtils.smoothstep(fall, 95, 760);
      root.rotation.order = "YXZ";
      root.rotation.z = -.32 * slump;
      root.rotation.x = -.14 * Math.sin(pi * clamp(fall / 320, 0, 1));
      root.position.y -= .035 * slump;
      const kinds = this.effects[id]?.kinds;
      if (roaming && root.visible && kinds?.length && !this.reduced) {
        if (!guest.aura) {
          guest.aura = new DrinkAura();
          this.scene.add(guest.aura.root);
        }
        guest.aura.update(now, dt, root.position, root.rotation.y, guest.speed, flying, kinds);
      } else if (guest.aura) guest.aura.root.visible = false;
      if (roaming && !flying && guest.speed > .12) {
        guest.step += dt * guest.speed;
        if (guest.step >= .215) { this.play(id, "step"); guest.step %= .215; }
      }
      guest.die.update(now);
      if (id === this.me && this.disc.visible && Math.hypot(guest.x - this.disc.position.x, guest.z - this.disc.position.z) < .3) this.disc.visible = false;

      this.drawGlass(id, guest, now, camera, roaming);
    }

    if (this.trophies) {
      const show = !this.view.lookout && !this.view.peek && !this.state?.night && !this.shot && this.view.mode !== "aim" && this.view.mode !== "mix";
      this.trophies.root.visible = show;
      const ceiling = 1 - 2 * (Math.max(0, rect.top) + 56) / this.height;
      if (show) this.trophies.update(this.state?.players ?? [], this.guests, camera, this.reduced ? 0 : now, ceiling);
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
    if (this.shot) {
      const victim = this.guests.get(this.shot.victim);
      if (victim) this.trail.update(this.shot, now - this.shot.start, victim, camera, this.reduced);
    }
    this.tickPrompt(aimed);
    this.tickFx(now, dt);

    // Middle label + seat anchors projected from the table.
    const middle = point.set(0, 1.19, 0).project(camera);
    const cx = offsetX + middle.x * this.width * .5, cy = offsetY - middle.y * this.height * .5;
    if (this.center) {
      this.center.style.left = cx + "px";
      this.center.style.top = cy + "px";
      // Leave the candle visible in the lobby. Centre the actual game prompts over the felt.
      const offset = this.state?.phase === "lobby" || this.state?.phase === "team" || this.view.mode !== "overview" || this.view.roomView;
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
      const hide = !!this.shot || (this.holderWatching() && id !== this.holder) || !!this.view.dealing || this.view.roomView || (id === this.me && localSeat) || Math.abs(projected.z) > 1 ||
        this.view.mode === "mix" || this.view.mode === "follow" ||
        (!wide && (sx < -20 || sx > rect.width + 20 || sy < 0 || sy > rect.height + 20));
      seat.hidden = hide;
      seat.classList.toggle("inn-nearby", this.view.mode === "follow");
      if (hide) return;
      const ownRack = wide && this.view.drafting && id === this.me && sy > rect.height*.72;
      const px = clamp(sx - (ownRack ? rect.width * .31 : 0), limit, rect.width - limit);
      const py = wide ? clamp(sy, top, Math.max(top, rect.height - edge)) : sy;
      seat.style.left = px + "px";
      seat.style.top = py + "px";
      const direction = guest.angle + this.view.heading;
      // The second pair of guests sits behind the near pair in a full room.
      // Lift those two labels into the clear space over their own heads.
      const captain = this.state?.phase === "team" && id === this.state.leaderId && id !== this.me;
      const above = captain || (!wide && this.seats.length >= 9 && this.view.mode==="seat" &&
        this.state?.phase==="lobby" && Math.cos(direction)>-.52 && Math.cos(direction)<-.09);
      const tagY = point.set(anchor.x,above ? 3.28 : 1.27,anchor.z).project(camera);
      const side = Math.sin(direction);
      // On a wide screen keep the far guests' names inside the rim, clear of nearby faces.
      const inset = !wide && rect.width >= 540 && this.seats.length >= 6 && Math.cos(direction) > -.1;
      const push = side * Math.pow(Math.abs(side), 5) * Math.min(rect.width * .05, 65) * (inset ? -.55 : 1);
      const labelX = ownRack ? 0 : clamp(sx + (above ? 0 : push), limit, rect.width - limit) - px;
      const stagger = !wide && this.seats.length >= 8 && rect.width < 540
        ? Math.max(0, .20 - Math.cos(direction)) * 36 : 0;
      seat.style.setProperty("--label-x", Math.round(labelX) + "px");
      seat.style.setProperty("--label-y", Math.round(above ? Math.max(66,offsetY - tagY.y * this.height * .5) - sy : offsetY - tagY.y * this.height * .5 - sy + 5 + stagger) + "px");
      seat.classList.toggle("is-aimed", aimed?.id === id);
      seat.classList.toggle("is-lit", !!this.flames.get(id)?.visible);
    });
    this.gpu.render(this.scene, camera);
  }

  private guestIndex(id: string) {
    return Math.max(0, this.state?.players.findIndex(player => player.id === id) ?? 0);
  }

  private tickCards(now: number, elapsed: number) {
    const count = this.guests.size;
    const night = this.state?.night;
    const bowed = !!night && !this.state?.recovery && (night.step === "bow" ? night.done.includes(this.me) :
      night.step !== "peek" && night.step !== "dawn" && !this.priv?.night?.raised);
    this.view.bowed = this.reduced ? Number(bowed) :
      T.MathUtils.damp(this.view.bowed, Number(bowed), 6, Math.max(0,elapsed)*.001);
    this.stage?.toggleAttribute("data-bowed",this.view.bowed>.6);
    if (this.state?.recovery || (!this.lightsFor && !this.delivery && !this.collection && night?.step !== "peek")) this.dealStart = -Infinity;
    const timeline = Math.max(0,now-this.dealStart);
    const lights = timeline < this.lightsFor;
    const round = this.collection ?? this.delivery;
    const cards = this.collection ? this.state?.history.at(-1)?.cards ?? [] : [];
    const n = cards.length;
    const offset = this.collection ? SEAL_MS : this.lightsFor;
    const age = timeline - offset;
    const last = this.lastDealFrame - offset;
    const duration = round || night?.step === "peek" ? dealDuration(count,round) : 0;
    const handling = !lights && age < duration;
    const showing = n > 0 && Number.isFinite(timeline);
    const dealing = lights || handling || showing && timeline < revealedAt(n);
    const dealer = this.hall.dealer;
    const hosting = !!this.state && !["lobby","result"].includes(this.state.phase);
    const moving = showing || !!duration && !lights && age < duration+1600;
    dealer.update(now, moving ? age : Infinity, count, moving ? round : undefined, hosting);
    this.view.dealing = dealing || showing ? {
      elapsed:age, bartender:dealer.root.position, collecting:!!this.collection, lights,
      spread: showing ? timeline - spreadAt(n) : undefined, cards:n
    } : undefined;
    this.stage?.toggleAttribute("data-dealing",dealing);
    this.stage?.toggleAttribute("data-lights",lights);
    this.stage?.toggleAttribute("data-showdown",showing);
    if (showing) this.board.root.visible = false;
    this.showdown.tick(showing ? cards : [],timeline,dealer.root.position);
    this.lamps.tick(now);
    if (showing) {
      for (let i=0;i<n;i++) {
        const cue = turnAt(n,i)+TURN_MS*.44;
        if (this.lastDealFrame < cue && timeline >= cue && timeline-cue < 220)
          this.sound.play("card",{gain:.93,pan:(i-(n-1)/2)*.12});
      }
    }
    if (last < duration && Number.isFinite(age)) {
      const crossed = (t:number) => last < t && age >= t && age - t < 220;
      if (round?.collect && crossed(shuffleMs(count,round))) this.sound.play("shuffle");
      if (age>0 && !round?.collect && Math.floor(age / 330) !== Math.floor(last / 330)) this.sound.play("step",{gain:.45});
      for (let i=0; i<count; i++) {
        if (round && !round.seats.includes(i)) continue;
        for (let copy=0; copy<(round && !round.collect ? 2 : 1); copy++) {
          if (crossed(dealLandingMs(i,count,round,copy))) {
            this.sound.play(round?.collect ? "collect" : "card", {gain:.76,pan:Math.sin((i-.5)*2*pi/count)*.6});
          }
        }
      }
    }
    this.lastDealFrame = timeline;
    const reading = this.cardTarget() && !dealing && this.cardOpen;
    if (!reading) this.closeCard();
    this.ballots.tick(now,dealer,round,handling);
    if (lights) this.ballots.root.visible = false;
    if (this.state?.phase === "team") this.party.tick(now);
    this.view.ballot = !reading && !dealing && !!this.priv?.canVote;
    if (this.ballots.sealing && (!showing || age < 0)) this.view.dealing = undefined;
    this.view.mission = !reading && (this.ballots.sealing || !dealing && !!this.priv?.canMission);
    const previous = this.lean;
    const step = clamp(reading ? Math.min(now - this.cardSince,elapsed) : elapsed, 0, 190) / (reading ? LIFT_MS : 470);
    this.lean = this.reduced ? Number(reading) : clamp(this.lean + (reading ? step : -step),0,1);
    if (previous < .4 && this.lean >= .4) this.sound.play("card",{gain:.64,speed:.2});
    this.view.peek = T.MathUtils.smoothstep(this.lean,0,.93);
    this.stage?.toggleAttribute("data-peeking", this.lean > 0);
    if (this.state?.phase === "team") this.party.root.visible = !this.lean && !this.state.recovery;
    if (this.lean) this.ballots.root.visible = this.lamps.root.visible = false;
  }

  private drawCard(id: string, guest: Guest, now: number) {
    const state = this.state, night = state?.night, mine = id === this.me;
    const card = guest.card, index = this.guestIndex(id);
    card.root.visible = !!state && !state.recovery && !!this.priv?.role && (state.phase === "reveal" || !!this.lean && mine);
    if (!card.root.visible) { card.curl(0); return; }
    card.root.position.copy(card.rest);
    card.root.rotation.set(0,pi-guest.angle,0);
    const inHand = night?.step === "peek" && this.hall.dealer.dealCard(index,card.root,card.rest);
    card.shadow.visible = !inHand;
    if (inHand) { card.curl(0); return; }

    let lift = 0;
    if (mine && this.view.mode === "seat" && this.lean && this.priv?.role) {
      card.identify(this.priv.role, this.priv.servantVariant, guest.avatar);
      lift = T.MathUtils.smoothstep(this.lean,.36,1);
    } else if (!mine && night?.step === "peek" && guest.examinedAt !== undefined) {
      // Other seats see only an unmarked fold and the public gesture.
      const landed = this.dealStart + dealLandingMs(index,this.guests.size);
      const t = now - Math.max(landed + 100,guest.examinedAt);
      lift = T.MathUtils.smoothstep(t,150,680) - T.MathUtils.smoothstep(t,1540,2060);
    }
    card.curl(lift);
    if (night?.step === "peek") guest.actor.manner(lift > .02 ? "card" : undefined);
  }

  private drawGlass(id: string, guest: Guest, now: number, camera: T.PerspectiveCamera, roaming: boolean) {
    const cup = this.cups[id];
    const glass = this.glasses.get(id);
    const isMe = id === this.me;
    if (!guest.actor.carrying || this.view.dealing?.collecting || this.view.mode === "mix" || (isMe && (this.view.lookout || this.view.peek))) {
      if (glass) glass.root.visible = false;
      return;
    }
    const g = glass ?? this.glassOf(id);
    const mix = cup?.mix ?? g.recipe ?? [];
    if (g.recipe !== mix && mix.length) {
      g.recipe = mix;
      const hex = cup?.seal?.color??blend(mix);
      g.mesh.color.setHex(hex);
      g.mesh.emissive.setHex(hex);
    }
    const fill = cup && !cup.left ? cup.mix.length/MEASURES : ((cup?.left ?? 0) + 1 - T.MathUtils.smoothstep(now - g.sippedAt,220,550)) / SIPS;
    g.liquid.visible = fill > 0;
    g.decorate(cup?.seal,fill,now);
    g.mesh.emissiveIntensity=.1+(cup?.seal?.grade??0)*.051;
    const radius = .91 + .09 * fill;
    g.liquid.scale.set(radius, fill, radius);
    g.liquid.position.y = .042 + .131 * fill;
    g.liquid.rotation.y = now * .0008;
    if (isMe && this.view.mode === "seat" && !this.view.dealing && guest.actor.sip > 0) {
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
      const serving = this.state?.phase === "mission" || this.state?.phase === "vote";
      const k = (Math.hypot(guest.x, guest.z) - (serving ? 1.46 : .94)) / (Math.hypot(guest.x, guest.z) || 1);
      g.root.position.set(guest.x * k + .56 * Math.cos(guest.angle), TABLE.top + .006, guest.z * k + .56 * Math.sin(guest.angle));
      g.root.scale.setScalar(.57);
    }
  }

  private windAt = 0;
  private updateWind(now:number) {
    if (!this.sound.enabled || now < this.windAt) return;
    this.windAt = now + 130;
    const pos=this.motionRef.localPose ?? this.guests.get(this.me);
    let nearest:Fixture|undefined, distance=Infinity;
    for (const id of this.fixtures) {
      const f=FIXTURES[id];
      if (!pos || !f || (f.kind !== "door" && f.kind !== "window")) continue;
      const d=Math.hypot(pos.x-f.x, pos.z-f.z);
      if (d<distance) {distance=d; nearest=f;}
    }
    if (!nearest) return this.sound.wind(0);
    point.set(nearest.x,2,nearest.z).project(this.view.camera);
    this.sound.wind(.76/(1+.085*distance*distance),point.x*.72);
  }

  private tickProps(now: number, dt: number) {
    this.updateWind(now);
    const sim = this.motionRef.localPose;
    this.nearby = sim && this.view.mode === "follow" && this.state?.phase !== "result"
      ? this.view.lookout ?? nearestFixture(sim.x,sim.z) : undefined;
    this.byBar = !!sim && this.motionRef.roaming && near("mix", sim.x, sim.z);
    if (this.headingToBar && !this.motionRef.destination) {
      this.headingToBar = false;
      if (this.byBar && this.view.mode === "follow") this.enterBar();
    }
    const counter = this.hall.counter;
    const mixing = this.view.mode === "mix";
    const cup = this.cups[this.me];
    this.stage?.toggleAttribute("data-serving", mixing && (!!cup?.left || counter.busy));
    const mix = cup?.mix;
    if (mix !== this.mixedRecipe) {
      this.mixedRecipe = mix;
      this.mixedColor = cup?.seal?.color??(mix?.length ? blend(mix) : 0xffffff);
    }
    if(this.errand && !this.motionRef.destination){
      const {x,z,op}=this.errand;
      this.errand=undefined;
      if (sim && Math.hypot(sim.x-x,sim.z-z)<=reachAt(x,z)+.5)this.hooks?.scene(op);
      else this.hooks?.toast("够不着。");
    }
    const stage=this.stageRect!;
    const center={x:stage.left+stage.width*.5,y:stage.top+stage.height*.5};
    const cursor=!this.coarse && this.pointer || center;
    this.tray.update(now,this.view.camera,this.placing?this.ndc(cursor.x,cursor.y):undefined);
    this.aiming=mixing && !counter.busy && !cup?.left ? this.barTarget(cursor.x,cursor.y) : undefined;
    counter.highlight(this.aiming?.kind==="bottle" && counter.selected<0?this.aiming.slot:-1);
    const measures = cup?.left ? cup.left / SIPS * MEASURES : mix?.length ?? 0;
    counter.update(now,dt,mixing,measures,this.mixedColor,cup?.seal);
    if (!mixing && this.ledger?.open)this.ledger.close();
    if (this.putButton) {
      const hidden=mixing?counter.busy || (!cup && counter.selected<0):!cup;
      if (this.putButton.hidden!==hidden)this.putButton.hidden=hidden;
      const label=mixing?(counter.selected>=0?"归瓶":"洗杯"):this.placing?"取消":"放下";
      if(this.putButton.textContent!==label)this.putButton.textContent=label;
    }
  }

  private tickPrompt(aimed: PlayerPublic | null) {
    const el = this.prompt;
    if (!el) return;
    const state = this.state, mode = this.view.mode, cup = this.cups[this.me];
    let text = "", active = false;
    if (mode === "aim") {
      text = aimed ? `向 ${aimed.name} 开枪` : "瞄准";
      active = !!aimed && !!this.priv?.canAssassinate;
    } else if (mode === "mix") {
      const counter = this.hall.counter;
      const n=cup?.mix.length??0;
      const target=this.aiming;
      const bottle=POURS[counter.selected];
      if (counter.busy) text="";
      else if (cup?.left) text=glassName(cup.seal)+"　·　端起";
      else if (bottle) text=bottle.name+"　"+("●".repeat(n)+"○".repeat(MEASURES-n));
      else if(target?.kind==="book") text="酒保手记";
      else if(target?.kind==="bottle")text=POURS[counter.shelves.slots[target.slot].pour].name;
      else if(cup)text="端起　"+("●".repeat(n)+"○".repeat(MEASURES-n));
      else text="取空杯";
      active=!!text;
    } else if (state && !state.recovery && !mustSit(state.phase) && !this.placing) {
      const found=!cup && this.withinReach();
      if (found)text=glassName(found.cup.seal)+" · 拾起";
      else if (this.nearby) text=actions[this.nearby.kind][Number(this.active(this.nearby.id))];
      else if (cup?.left && state.phase !== "result") text=glassName(cup.seal)+" · 抿一口";
      else if (mode==="follow" && this.byBar) text="吧台";
      active=!!text;
      if (active && !this.coarse) text="E · "+text;
    }
    if (el.textContent !== text) el.textContent = text;
    if (el instanceof HTMLButtonElement && el.disabled === active) el.disabled = !active;
    el.classList.toggle("on", !!text);
    if (el.dataset.mode !== mode) el.dataset.mode = mode;
    if (this.stage && this.stage.dataset.mode !== mode) this.stage.dataset.mode = mode;
  }

  private tickAim(now: number, camera: T.PerspectiveCamera, rect: DOMRect, target: PlayerPublic | null) {
    const age = this.shot ? now - this.shot.start - FIRE_MS : Infinity;
    const firstPerson = this.view.mode === "aim";
    const shooterId = this.shot?.shooter ?? this.holder;
    const shooter = shooterId && this.guests.get(shooterId);
    this.gun.visible = !!shooter && (!this.shot || age < 950);
    // A slow download must not move the muzzle during a draw or a shot.
    if (!this.gun.visible && this.pendingGun) {
      this.gunBody.removeFromParent();
      disposeAssets(this.gunBody);
      this.gunBody = this.pendingGun;
      this.pendingGun = undefined;
      this.gun.add(this.gunBody);
      this.flare.position.z = .244;
    }
    if (!shooter || !this.gun.visible) return;
    const recoil = this.reduced || age < 0 ? 0 : Math.pow(clamp(1-age/370,0,1),2);
    const pull = 1 - T.MathUtils.smoothstep(now-this.drawnAt,0,420);
    this.flare.visible = !this.reduced && age >= 0 && age < 125;
    this.flare.scale.setScalar(.54+recoil*.36);
    this.gunHand.visible = firstPerson;
    if (!firstPerson) {
      shooter.actor.holdGun(this.gun.position);
      const aim = this.shot && this.guests.get(this.shot.aim);
      this.gun.scale.setScalar(2.12);
      this.gun.lookAt(aim ? point.set(aim.x,2.06,aim.z) : point.set(0,2.12,0));
      this.gun.translateZ(.26);
      this.gun.position.y += .16;
      if (this.shot && age >= 0 && !this.shot.origin) {
        this.shot.origin = this.flare.getWorldPosition(new T.Vector3());
        // The additive muzzle sprite needs no extra scene light. Changing the
        // light count here would recompile every lit shader during the shot.
        this.sound.play("shot");
      }
      this.gun.rotateX(-.28*recoil);
      return;
    }
    const focal = this.height/(2*Math.tan(T.MathUtils.degToRad(camera.fov)*.5));
    const x = rect.width*.159/focal, y = rect.height*.259/focal;
    const distance = .56;
    const size = clamp(rect.height/focal,.58,1.35);
    this.gun.scale.setScalar(size);
    this.gun.position.set(distance*x, -distance*y + recoil*.046 - pull*.39, -distance+recoil*.065);
    this.gun.position.applyQuaternion(camera.quaternion).add(camera.position);
    this.gun.quaternion.copy(camera.quaternion);
    this.gun.rotateY(pi+Math.atan(x)*.78);
    this.gun.rotateX(-Math.atan(y)*.62-recoil*.32+pull*.8);
    this.gun.rotateZ(-.06-recoil*.21-pull*.52);
    if (this.crosshair) {
      this.crosshair.classList.toggle("hot", !!target);
      this.crosshair.style.left = rect.width/2+"px";
      this.crosshair.style.top = rect.height/2+"px";
    }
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
    if (this.shot && now - this.shot.start >= SHOT_MS) {
      this.clearShot();
      this.updateNightManners();
    }
    this.disc.scale.setScalar(1 + .14 * Math.sin(now * .01));
  }

  dispose() {
    this.ledger?.close();
    this.sound.stopWind();
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.keys.abort();
    this.view.dispose();
    this.motionRef.world = undefined;
    this.motionRef.onSelf = undefined;
    this.host?.parentElement?.removeAttribute("data-world");
    this.host?.replaceChildren();
    const outfits = Array.from(this.wardrobe.values()).flatMap(outfit => Object.values(outfit));
    this.showdown.dispose();
    this.ballots.dispose();
    this.back.dispose();
    this.scene.environment?.dispose();
    for (const guest of this.guests.values()) guest.aura?.dispose();
    this.animals.dispose();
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
