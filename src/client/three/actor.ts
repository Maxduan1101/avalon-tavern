import * as T from "three";
import { TABLE } from "../../shared/floorPlan";
import type { HouseAvatar as Avatar, Gesture, HeadPose } from "../../shared/tavern";
import { makeHead } from "./heads";
import { blushBody } from "./blush";
import { bindBlush } from "./blushRig";
import { roseBody } from "./roseOutfit";
import { bunBody, gripLoop } from "./bunOutfit";
import { CatWalk, handLoop } from "./catWalk";
import { makeTabby } from "./tabby";
import { streetBody } from "./streetHeads";
import { fumoBody } from "./fumo";
import { penguinBody, penguinTail } from "./penguin";
import { snowcatBody, snowcatTail } from "./snowcat";
import { herbBasket, mossBody, mossTail } from "./moss";
import { CostumeNeck } from "./neck";
import { batch } from "./batch";

// The middle of each hat, between ears, in head-local coordinates.
const perch: Record<Avatar, number> = {
  moss: .787, kid: .95, phone: .78, bun: 1.019, ice: .64, penguin: .94, snowcat: .54, rose: .68, blush: .732,
};

// Half-widths in world units including idle sway and the projecting brim or ears.
// The narrower costumes fit inside even the smallest seat sector.
const span: Partial<Record<Avatar, number>> = {
  moss: 1.091, kid: 1.16, penguin: .98, snowcat: 1.157,
};
// The sole has a rounded tread and a nearly flat leather welt. Project both
// after the knee bends, accounting for the longer leg above the shoe.
const soleAxis=new T.Vector3(), inverse=new T.Quaternion();
function bootReach(leg:T.Group,foot:T.Group) {
  soleAxis.set(0,1,0).applyQuaternion(inverse.copy(leg.quaternion).invert()).multiply(leg.scale);
  const shin=-foot.position.y*soleAxis.y;
  const {x,y,z}=soleAxis.applyQuaternion(inverse.copy(foot.quaternion).invert());
  return shin-.056*z+Math.max(.44*y+Math.hypot(.119*x,.038*y,.196*z),
    .461*y+Math.hypot(.107*x,.172*z),.45*y+Math.hypot(.119*x,.195*z));
}

const ball = new T.SphereGeometry(1,20,14);

// At the top of a sip the near lip of the glass meets the mouth. Fit the
// elbow as well as the shoulder so the forearm clears the costume.
// [shoulder offset xyz, upper arm xyz, forearm xz] in joint space.
const sipPose: Record<Avatar, [number,number,number,number,number,number,number,number]> = {
  moss:    [-.046, .055, .148, -1.56, -.56, .16, -.42,-.09],
  blush:   [-.064, .022, .124,-1.652,-.188,-.085,-.21, .06],
  rose:    [-.071,-.064, .001, -1.24, -.32, .28,-1.18,-.37],
  bun:     [-.035,-.136, .007, -1.24, -.32, .28,-1.18,-.37],
  kid:     [-.055, .054, .259, -1.56, -.48, .2,  -.34,-.09],
  phone:   [-.059, .037, .197, -1.56, -.48, .2,  -.18,-.09],
  ice:     [-.05,  .018, .152, -1.52, -.52, .16, -.18,-.09],
  snowcat: [-.064, .036, .347,-1.662, -.39,-.085,-.21, .06],
  penguin: [-.13,  .153, .411,-1.968,-.367,-.085,-.21, .06],
};

// Joint-local coordinates keep the weave fixed to each moving sleeve. Fade
// individual threads out before they become smaller than two screen pixels.
const clothFinish = new T.MeshStandardMaterial({ vertexColors: true, roughness: .91 });
clothFinish.onBeforeCompile = shader => {
  const threads = "varying vec2 vThreads;\n";
  shader.vertexShader = threads + shader.vertexShader.replace("#include <begin_vertex>", `
    #include <begin_vertex>
    vThreads = vec2(position.x + .72 * position.z + .21 * position.y,
                    position.y - .18 * position.x + .13 * position.z) * vec2(37., 44.);
  `);
  shader.fragmentShader = threads + shader.fragmentShader.replace("#include <color_fragment>", `
    #include <color_fragment>
    vec2 threadVisibility = 1. - smoothstep(vec2(.17), vec2(.49), fwidth(vThreads));
    vec2 weave = .5 - abs(fract(vThreads) * 2. - 1.);
    diffuseColor.rgb *= 1. + .12 * dot(weave, threadVisibility);
  `);
};

// A soft upper edge separates dark locks and fur from the night sky. The
// lower face and lighter complexions keep the existing room lighting.
const headFinish = new T.MeshStandardMaterial({ vertexColors: true, roughness: .79 });
headFinish.onBeforeCompile = shader => {
  shader.fragmentShader = shader.fragmentShader.replace("#include <opaque_fragment>", `
    float grazing = 1. - saturate(dot(normal, geometryViewDir));
    float darkFibre = 1. - smoothstep(.015, .13, max3(diffuseColor.rgb));
    float moon = smoothstep(-.45, .65, normal.y);
    outgoingLight += vec3(.024, .049, .088) * darkFibre * grazing * grazing * (.24 + .76 * moon);
    #include <opaque_fragment>
  `);
};

/** Table manners layered over the ordinary walk/sit animation. */
export type TablePose = "bow" | "raise" | "card" | "drink" | "gun" | "slump";

type Outfit = {
  coat:T.Group; sleeve:T.Group; hand:T.Group; thigh:T.Group; boot:T.Group;
  sockFlower?:T.Group; skirt?:T.Mesh; phone?:T.Group; curledTail?:T.Group; basket?:T.Group; kitten?:T.Group; purse?:T.Group; strap?:T.Group; loop?:T.Group;
};

function body(avatar:Avatar): Outfit {
  switch (avatar) {
    case "ice": return fumoBody();
    case "penguin": return penguinBody();
    case "snowcat": return snowcatBody();
    case "moss": return {...mossBody(), basket: batch(herbBasket())};
    case "blush": return blushBody();
    case "rose": return roseBody();
    case "bun": return { ...bunBody(), kitten: makeTabby(), loop: handLoop() };
    case "kid":
    case "phone": return streetBody(avatar);
  }
}

const tails: Partial<Record<Avatar, () => T.Group>> = {moss:mossTail, penguin:penguinTail, snowcat:snowcatTail};

export function costume(avatar:Avatar) {
  const outfit = body(avatar);
  const head = makeHead(avatar);
  head.name = avatar;
  const joints = head.children.filter(({userData: part}) =>
    part.blink || part.wiggle || part.eye || part.mouth);
  for (const joint of joints) {
    head.remove(joint);
    batch(joint as T.Group, true, joint.userData.wiggle ? headFinish : undefined);
    joint.userData.rest = joint.rotation.z;
    if (avatar === "bun" && joint.userData.wiggle) joint.userData.pitch = joint.rotation.x;
  }
  batch(head, true, headFinish);
  for (const joint of joints) head.add(joint);
  for (const part of [outfit.coat, outfit.sleeve, outfit.thigh]) {
    if (part) batch(part, true, avatar === "bun" ? undefined : clothFinish);
  }
  if (outfit.phone) batch(outfit.phone);
  if (outfit.curledTail) batch(outfit.curledTail);
  batch(outfit.hand);
  if (avatar === "bun") gripLoop(outfit.hand);
  batch(outfit.boot);
  const tail = tails[avatar]?.() ?? new T.Group();
  return { head, tail:batch(tail), ...outfit };
}

export class Actor {
  root = new T.Group();
  readonly blushRig?:ReturnType<typeof bindBlush>;
  private chest = new T.Group();
  private head:T.Group;

  trophyPosition(out: T.Vector3) {
    return this.head.localToWorld(out.set(0, perch[this.head.name as Avatar], 0));
  }

  private readonly headHeight:number;
  private readonly headScale:number;
  private readonly plush:boolean;
  private readonly penguin:boolean;
  private readonly snowcat:boolean;
  private quiet = 0;
  private doze = 0;
  private fit = 1;
  private napSpace = 1;
  private skirt?:T.Mesh;
  private handset?:T.Group;
  private basket?:T.Group;
  private walk?:CatWalk;
  private purse?:T.Group;
  private strap?:T.Group;
  private pace=0;
  private lead=1;
  private tail:T.Group;
  private curledTail?:T.Group;
  private look=0;
  private lastJump=0;
  private landing=0;
  private limbs: {s:number; arm:T.Group; shoulder:T.Vector3; paw:T.Group; leg:T.Group; foot:T.Group}[] = [];
  private bubbles:T.Mesh<T.SphereGeometry,T.MeshBasicMaterial>[]=[];
  private action?:Gesture;
  private started = -10000;
  private angle = 0;
  private stride = 0;
  private style?: TablePose;
  carrying = false;
  sip = 0;
  /** Track the mitten in world space, keeping the glass upright as the wrist rotates. */
  aiming = 0;
  private reach = new T.Vector3();
  private gaze = new T.Vector2();
  private extension?: CostumeNeck;
  holdGun(position:T.Vector3) {
    return this.limbs[1].paw.localToWorld(position.set(0,-.36,.12));
  }
  grip(position: T.Vector3) {
    const paw = this.limbs[1].paw;
    return paw.localToWorld(position.set(0,-.426,this.penguin ? .037 : .086));
  }
  private pose: Record<TablePose, number> = { bow: 0, raise: 0, card: 0, drink: 0, gun: 0, slump: 0 };

  constructor(outfit:ReturnType<typeof costume>, inRoom=false) {
    this.root.add(this.chest);
    this.head = outfit.head.clone();
    this.tail=outfit.tail.clone();
    this.tail.position.set(0,.862,-.313);
    this.root.add(this.tail);
    if (outfit.basket) {
      this.basket = outfit.basket.clone();
      this.root.add(this.basket);
    }
    if (outfit.curledTail) {
      this.curledTail = outfit.curledTail.clone();
      this.root.add(this.curledTail);
    }
    const coat=outfit.coat.clone();
    this.chest.add(coat,this.head);
    if (outfit.kitten && outfit.loop && outfit.purse && outfit.strap) {
      this.walk = new CatWalk(this.root,outfit.kitten,outfit.loop,inRoom);
      this.purse = outfit.purse.clone();
      this.purse.position.set(.336,1.05,.24);
      this.strap=outfit.strap.clone();
      this.chest.add(this.purse,this.strap);
    }
    if (outfit.phone) {
      this.handset = outfit.phone.clone();
      this.chest.add(this.handset);
    }
    if (outfit.skirt) {
      this.skirt = outfit.skirt.clone();
      this.chest.add(this.skirt);
    }
    const fumo = this.head.name === "ice";
    this.penguin = this.head.name === "penguin";
    this.snowcat = this.head.name === "snowcat";
    const longLegs = !!this.walk || this.head.name === "rose";
    const blush = this.head.name === "blush";
    const human = blush || longLegs || this.head.name === "kid" || this.head.name === "phone";
    this.plush = !human;
    if (this.basket) {
      coat.scale.set(1.174,1.13,1.065);
      coat.position.y=-.102;
      this.tail.scale.set(1.008,1,1);
      this.basket.scale.setScalar(1.24);
    }
    this.headHeight = blush ? 2.066 : this.penguin ? 1.86 : fumo ? 1.942 : this.walk ? 1.936 : this.head.name === "rose" ? 1.966 : human ? 2 : 1.95;
    this.headScale = blush ? 1.136 : this.penguin ? 1.20 : fumo ? 1.215 : this.walk ? .62 : this.head.name === "rose" ? .774 : this.basket ? 1.03 : human ? 1.17 : 1.22;
    this.head.position.set(0, this.headHeight, .015);
    this.head.scale.setScalar(this.headScale);
    for (const s of [-1,1]) {
      const arm=outfit.sleeve.clone(), leg=outfit.thigh.clone(), foot=outfit.boot.clone();
      arm.position.set((this.penguin ? .504 : fumo || this.snowcat ? .399 : .34)*s, this.penguin ? 1.07 : fumo ? 1.266 : 1.25, 0);
      const paw=outfit.hand.clone();
      paw.position.y=-.279;
      paw.scale.x=-s;
      arm.add(paw);
      leg.position.set((this.penguin ? .207 : fumo || this.snowcat ? .184 : .16)*s,.793,0);
      foot.position.set(0,this.penguin ? -.16 : -.32,0);
      if (blush) {
        arm.position.set(.287*s,1.251,0);
        leg.position.x=.137*s;
      } else if (longLegs) {
        arm.position.set((this.walk ? .27 : .328)*s,this.walk ? 1.39 : 1.376,0);
        leg.scale.y=this.walk ? 1.29 : 1.145;
        foot.position.y=-.395;
        if (outfit.sockFlower) {
          foot.scale.x=-s;
          leg.rotation.order="YXZ";
          if (s<0) foot.add(outfit.sockFlower.clone());
          else paw.scale.x=1;
        }
        paw.position.y=this.walk ? -.34 : -.383;
        paw.scale.y=.977;
      } else if (this.basket) {
        leg.position.x=.213*s;
        leg.scale.set(1.265,1,1.12);
        arm.position.set(s*.425,1.287,0);
        arm.scale.set(1.123,1.128,1.08);
      }
      leg.add(foot);
      this.root.add(leg);
      this.chest.add(arm);
      this.limbs.push({s,arm,shoulder:arm.position.clone(),paw,leg,foot});
    }
    if (blush && this.skirt) {
      // Keep the same pose driver and prop sockets as the other guests. Only
      // the three bound meshes are visible, including in the shadow pass.
      this.blushRig=bindBlush({chest:this.chest,coat,head:this.head,skirt:this.skirt,limbs:this.limbs},outfit);
      this.chest.visible=false;
      for(const {leg} of this.limbs) leg.visible=false;
      this.root.add(this.blushRig.rig);
    }
    for (let i=0;i<6;i++) {
      const puff=new T.Mesh(ball,new T.MeshBasicMaterial({color:i%2?0xc7ed5a:0x90d24a,transparent:true,depthWrite:false}));
      this.root.add(puff);
      this.bubbles.push(puff);
    }
  }

  /** Keep adjacent hats inside the angle between chairs. Never shrink the shared model. */
  fitSeat(count:number) {
    this.napSpace = count < 8 ? 1 : 0;
    const width = span[this.head.name as Avatar];
    this.fit = width && count >= 8 ? Math.min(1, (TABLE.seat * Math.sin(Math.PI / count) - .012) / width) : 1;
  }

  gesture(action:Gesture,now:number) {
    this.action=action;
    this.started=now;
  }

  /** Which table manner the actor should hold. Only one at a time; transitions blend. */
  manner(style?: TablePose) {
    this.style = style;
  }

  animate(now:number,dt:number,idx:number,seated:boolean,yaw:number,speed:number,jump:number,interest:number,headPose?:HeadPose,local=false) {
    const t=now*.001, phase=t*2.6+idx*2.7, age=(now-this.started)*.001;
    for (const key of Object.keys(this.pose) as TablePose[]) {
      if (key === "drink" && !this.style) {
        // The sip already eases in and out. A second filter makes the wrist lag behind the rim.
        this.pose.drink = this.sip;
        continue;
      }
      const want = this.style === key ? 1 : 0;
      this.pose[key] += (want - this.pose[key]) * (1 - Math.exp(-dt * 7));
    }
    const mannerBow = this.pose.bow, mannerCard = this.pose.card, mannerDrink = this.pose.drink, mannerGun = Math.max(this.pose.gun,this.aiming), mannerSlump = this.pose.slump;
    const active=Math.max(0, Math.min(1,age*6,(1.48-age)*5));
    const gas=this.action==="fart"?active:0;
    const toss=this.action==="dice"?active:0;
    this.angle += Math.atan2(Math.sin(yaw-this.angle),Math.cos(yaw-this.angle))*(seated?1:1-Math.exp(-dt*15));
    this.root.rotation.y=this.angle;
    this.look=T.MathUtils.lerp(this.look,interest,1-Math.exp(-dt*9));

    const rose = this.head.name === "rose";
    const longLegs = !!this.walk || rose;
    const speedTarget=seated?0:T.MathUtils.clamp(speed,0,1);
    // Let the last step settle, instead of snapping both legs to attention.
    this.pace=longLegs && !seated ? T.MathUtils.damp(this.pace,speedTarget,16,dt) : speedTarget;
    const run=this.pace;
    this.stride += dt*(longLegs ? 7.2+6.7*run : 14.8*run)*(1-.76*jump);
    const step=Math.sin(this.stride), pass=Math.cos(this.stride);
    const sit=seated?1-jump:0;
    // Keep the same knee in front throughout the arc. A short bend absorbs touchdown.
    if(jump>0 && this.lastJump===0) this.lead=step>0?-1:1;
    const rise=(jump>this.lastJump?1:-1)*jump*Math.sqrt(Math.max(0,1-jump));
    this.landing=jump?0:this.lastJump>0?1:Math.max(0,this.landing-dt*4.7);
    const impact=Math.sin(this.landing*Math.PI);
    const bend=seated?0:impact;
    const drive=run*(1-jump)*(1-.65*bend);
    this.lastJump=jump;
    const lean=.103*run+.086*jump+.125*impact;
    const penguin = this.penguin;
    // When left alone the cat gradually nods off. A gesture, selection, or table cue
    // wakes it immediately. Each copy keeps its own timer, even with a shared outfit.
    if (this.snowcat) {
      const awake = (headPose && (headPose.wave || headPose.mouth || headPose.yaw || headPose.pitch || headPose.x || headPose.y || headPose.z)) || run > .01 || jump > 0 || active > 0 || interest > 0 || this.style || this.carrying;
      this.quiet = awake ? 0 : this.quiet + dt;
      const rest = this.quiet % (13 + idx*.31);
      const nap = T.MathUtils.smoothstep(rest,4.1,5.8) - T.MathUtils.smoothstep(rest,8.2,9.2);
      this.doze = T.MathUtils.damp(this.doze,nap,awake ? 19 : 7,dt);
    }
    const nap=this.doze;
    const waddle = penguin ? step*drive : 0;
    const roll=gas*.2+Math.sin(phase)*(longLegs ? .009:.023)+step*drive*(longLegs ? .031:.046)-this.lead*.05*jump+waddle*.127;
    // With a deep muzzle or a broad brim, tuck the chin instead of sending
    // the whole upper body through the table. Close the eyes at the same time.
    const classic = this.head.name==="ice";
    const fold = (classic ? .32 : .291) * mannerBow + .29 * mannerSlump;
    this.chest.rotation.set(lean+gas*.264+fold+.14*mannerGun+.114*mannerCard,step*drive*.085,roll,"YXZ");
    const phone=this.head.name==="phone";
    const relaxedPose = 1-Math.max(run,jump,sit,active,mannerDrink,mannerCard,mannerGun,mannerBow,mannerSlump);
    // The wrist leads a short brush past the cheek, only with a free hand.
    const tuck=rose && !this.carrying ? relaxedPose*T.MathUtils.smoothstep(Math.cos(.875*t+idx),.58,.975) : 0;
    const greet=!!this.walk && !this.carrying ? relaxedPose*T.MathUtils.smoothstep(Math.sin(.95*t+idx),.48,.914) : 0;
    const hello=this.basket && !this.carrying ? relaxedPose*T.MathUtils.smoothstep(Math.cos(.77*t+idx),.36,.79) : 0;

    this.chest.rotation.y-=.041*greet;
    this.chest.rotation.z+=.036*greet;
    const plush=this.plush;
    const size=this.headScale*(1-(1-this.fit)*sit);
    this.head.scale.setScalar(size);
    this.head.position.set(0,this.headHeight-(this.headScale-size)*.52,.015);
    // At a full table, tuck the ears in to clear the next chair.
    const room = this.napSpace;
    if (this.snowcat) {
      this.head.position.x = -.104*nap*room;
      this.head.position.y -= nap*(.142+.019*Math.sin(phase));
      this.head.position.z = .015+.147*nap*room;
    }
    const tilt=this.blushRig ? -.058 : plush ? -.082 : phone ? -.048 : longLegs ? -.043 : -.12;
    this.head.rotation.set(
      tilt+.238*nap-.11*this.look+(longLegs ? .017:.046)*Math.cos(phase)-lean*(longLegs ? .88:.73)-.29*rise+.076*impact
        +mannerBow * (classic ? .62 : .527) + mannerCard * .354 + mannerDrink * -.105 + mannerGun * -.1 + mannerSlump * .29,
      .084*nap+(longLegs ? .092:.17)*Math.sin(phase*.62)*(1-.74*run)*(1-mannerDrink)+.10*mannerDrink-.1*step*drive - mannerCard * .025 - mannerSlump * .5,
      longLegs ? .012*Math.sin(phase*.86)-.83*this.chest.rotation.z+.047*greet-.06*mannerSlump
        : (plush ? .019 : 0)-.081*hello+nap*(.248+.138*room)+.043*Math.sin(phase*.86)+this.lead*jump*(.163-.07*run)-roll*.4 - mannerSlump * .3,
    );
    const blink=Math.abs(((t+.67*idx)%(3.9+.23*(idx%5)))-.8);
    const wink=!this.blushRig && (jump>.48 || toss>.74);
    // Offset only the head. Convert the chair-space displacement to the
    // chest frame after the idle animation so clothes and feet stay put.
    const response = !headPose || local ? 1 : 1 - Math.exp(-dt*18);
    const stretch = this.reach;
    stretch.x += ((headPose?.x ?? 0)-stretch.x)*response;
    stretch.y += ((headPose?.y ?? 0)-stretch.y)*response;
    stretch.z += ((headPose?.z ?? 0)-stretch.z)*response;
    this.gaze.x += ((headPose?.yaw ?? 0)-this.gaze.x)*response;
    this.gaze.y += ((headPose?.pitch ?? 0)-this.gaze.y)*response;
    this.head.rotation.y += this.gaze.x;
    this.head.rotation.x += this.gaze.y;
    const speaking = (headPose?.mouth ?? 0) > .15;
    const length=stretch.length();
    if (this.extension) this.extension.visible=length>.005;
    if (length>.005) {
      if (!this.extension) {
        this.extension = new CostumeNeck(this.head.name as Avatar);
        this.root.add(this.extension);
      }
      this.head.position.add(stretch.clone().applyQuaternion(this.chest.quaternion.clone().invert()));
    }
    const relaxed=!classic && (mannerDrink>.66 || mannerSlump>.6 || mannerBow>.32);
    const stow=Math.max(mannerCard,mannerGun,mannerBow,mannerSlump);
    if (this.basket) this.basket.visible = !seated && !this.style && !toss;
    if (this.purse && this.strap) {
      this.strap.visible=this.purse.visible=!seated;
      // The bent knee pushes the bottom of the bag out, around the strap rings.
      const lift = Math.max(jump, bend*.68, drive*Math.max(0,-step)*.24);
      this.purse.rotation.set(-.32+.094*drive*pass+.18*rise-.78*lift,.56+.079*step*drive,
        .17+.038*Math.sin(phase-.6)+.101*step*drive+.45*lift);
    }
    if (this.handset) {
      this.handset.position.set(0,1.235-.377*stow,.565-.321*stow);
      this.handset.rotation.x=.372*(1-stow);
      this.handset.visible=stow<.98;
    }
    for (const joint of this.head.children) {
      if(joint.userData.eye) {
        const shut=wink ? joint.userData.eye>0 : relaxed || nap>.35 || blink<(this.snowcat ? .122 : .062);
        joint.visible=shut===joint.userData.closed;
      }
      if(joint.userData.mouth) joint.visible=joint.userData.mouth===(speaking || wink || greet>.48 ? "laugh" : "smile");
      if(joint.userData.blink) joint.scale.y=Math.min(1,.05+blink*10);
      if(joint.userData.wiggle) {
        const sign=Math.sign(joint.position.x||1);
        const sway=.041*Math.sin(phase)+.16*jump+.19*rise+.13*drive*pass-.14*impact;
        if (this.walk) {
          // The knot stays pinned, the open curls trail the shoulder swing.
          const curl=joint.userData.curl;
          const tip=curl ? -.67*this.head.rotation.x+.056*drive*(1+step*sign) : .024*rise;
          joint.rotation.x=T.MathUtils.damp(joint.rotation.x,joint.userData.pitch+tip,13,dt);
          joint.rotation.z=T.MathUtils.damp(joint.rotation.z,joint.userData.rest+sign*sway*(curl?.61:.14),12,dt);
        } else if (rose) {
          // Long locks lag the head, then settle towards the back of the dress.
          const back = joint.userData.train;
          const shift = .048*Math.sin(phase*.82+sign) + .094*step*drive;
          const pitch = back ? -.65*this.head.rotation.x+.12*drive+.16*jump : .023*pass*drive;
          joint.rotation.x=T.MathUtils.damp(joint.rotation.x,pitch,back?9:15,dt);
          joint.rotation.z=T.MathUtils.damp(joint.rotation.z,joint.userData.rest+(back ? shift : sign*sway*.51 + (sign>0 ? .09*tuck : 0)),12,dt);
        } else if (this.head.name==="ice") {
          joint.rotation.z=joint.userData.rest+sign*sway;
        } else {
          // The fruit lags behind a turn. The cat’s ears twitch independently.
          const twitch=(this.head.name==="moss" || this.snowcat) && joint.position.z<0
            ? .115*Math.max(0,Math.sin(phase*.83+sign))**18*Math.sin(phase*7) : 0;
          const target=joint.userData.rest+sign*(sway*(penguin?1.1:.8)+twitch+.132*nap)-.32*roll;
          joint.rotation.z=T.MathUtils.damp(joint.rotation.z,target,penguin?8:18,dt);
        }
      }
    }

    let reach=0;
    const restStep = longLegs ? relaxedPose * (1-mannerDrink) : 0;
    for(const {s,arm,shoulder,paw,leg,foot} of this.limbs) {
      const swing=s*step*drive, recovery=drive*Math.max(0,-s*pass);
      const front=s===this.lead;
      leg.rotation.x=-(plush ? 1.535 : 1.45)*sit+.565*swing-.38*recovery-.84*bend
        +jump*(front?-1.12:.12);
      foot.rotation.x=(plush ? .018 : 1.4)*sit+.12*drive+.92*recovery+1.46*bend
        +jump*(front?.68:1.02);
      if (longLegs && !seated) {
        // The rear heel lifts before the knee swings through; plant the
        // leading foot on a flatter sole and keep the skirt clear of it.
        const trail=Math.max(0,s*step)*drive;
        leg.rotation.x-=.1*swing+.055*drive;
        foot.rotation.x+=.126*trail-.093*drive;
        leg.rotation.x+=s*.074*restStep+(s>0 ? .201 : -.2)*greet;
        foot.rotation.x+=(this.walk ? (s>0 ? -.04 : .065) : (s>0 ? .105 : .058))*restStep
          +(s>0 ? .672 : .135)*greet;
      }
      if (longLegs) {
        leg.rotation.y=-.382*greet;
        leg.rotation.z=-s*(.017*restStep+.127*greet);
        foot.rotation.y=s*(.16*restStep+.06*drive)-(s>0 ? .124 : -.082)*greet;
        foot.rotation.z=s*.127*greet;
      }
      // Project the boot sole onto the ground, including its rounded toe. This
      // also lets the hips sink naturally as both knees flex on landing.
      if (penguin) {
        leg.rotation.x *= .7;
        foot.rotation.y = .18*s;
        foot.rotation.x = .43*sit+.15*recovery+.36*jump;
      }
      const pitch=foot.rotation.x+leg.rotation.x;
      const c=Math.cos(pitch), sn=Math.sin(pitch);
      const shin = -foot.position.y*leg.scale.y*Math.cos(leg.rotation.x);
      reach = Math.max(reach, penguin
        ? shin + .19*c + Math.max(.068*sn + Math.hypot(.095*c,.211*sn), .199*sn + Math.hypot(.085*c,.145*sn))
        : this.blushRig ? shin + .449*c + .05*sn + Math.hypot(.031*c,.185*sn)
        : this.walk ? bootReach(leg,foot)
        : rose ? shin + .422*leg.scale.y*c + .062*sn + Math.hypot(.056*leg.scale.y*c,.218*sn)
        : shin + .422*foot.scale.y*c + .072*sn + Math.hypot(.057*foot.scale.y*c, .248*sn));

      const fling=s===-1?toss*Math.sin(Math.min(1,age*1.55)*Math.PI):0;
      paw.rotation.x=-.18-drive*.45-jump*.19-fling*.74;
      paw.rotation.z=s*(.06+.11*drive);
      arm.rotation.order="YXZ";
      arm.rotation.x=-.22-sit*1.2+.29*drive-.68*swing+jump*(front?.63:-.55)-fling*.96;
      arm.rotation.z=s*(.218+jump*.43+.085*drive+.14*this.look);
      // The plush sits with its feet pointing forward and hands resting by the skirt.
      if (plush) {
        arm.rotation.x += .85 * sit;
        arm.rotation.z += s * (.064 - .228 * sit);
        leg.rotation.z = s * .206 * sit;
      }
      if (this.blushRig) {
        const rest=(1-sit)*(1-drive)*(1-jump);
        arm.rotation.x+=.693*sit+.225*rest+(s<0 ? .44*fling : 0);
        paw.rotation.x+=.136*rest;
        arm.rotation.z+=s*(.063-.262*sit+.126*jump+fling*1.16);
        leg.rotation.z=s*.052*sit;
      }
      if (penguin) {
        // Counterbalance the short steps with the flippers and spread them in the air.
        arm.rotation.z = s*(.356+.1*drive+.042*Math.sin(phase)+1.05*jump+.15*impact+.11*this.look);
        arm.rotation.x = -.11-.76*sit-.46*swing-.33*jump-.2*fling;
        paw.rotation.x = -.03-.07*swing;
        paw.rotation.z = s*(.018+.08*jump);
      }
      if (longLegs && !seated) {
        // One wrist trails the lead. The free arm counter-swings, then bends
        // at the elbow for a short greeting once the character stops.
        const beat=s*pass*drive;
        arm.rotation.x=-.106-(s<0?.25:.53)*swing+.083*beat-.093*jump-.53*fling;
        arm.rotation.z=s*(.419+.082*drive+.13*jump+.038*Math.sin(phase-.51));
        paw.rotation.x=-.238-.27*drive+.103*beat-.42*fling;
        paw.rotation.z=s*(.102+.046*Math.sin(phase));
        if (rose) {
          arm.rotation.x+=.14*swing-.096;
          arm.rotation.z-=.117*s;
          paw.rotation.x-=.095;
        } else if (s<0) {
          paw.rotation.x-=.196;
          arm.rotation.z-=.072+.061*greet;
          paw.rotation.z-=.201+.245*greet;
          paw.rotation.x-=.074*Math.sin(phase-.82);
        } else {
          arm.rotation.z+=greet*(.243+.064*Math.sin(phase*2));
          paw.rotation.z+=greet*(1.872+.177*Math.sin(phase*2-.55));
          paw.rotation.x-=greet*.113;
        }
      }
      if (this.basket?.visible) {
        if (s < 0) {
          arm.rotation.set(-.91-.16*swing-.28*jump,0,-.376-.11*jump);
          paw.rotation.set(-.57,-2.83,.03);
        } else if (!this.carrying) {
          // Greet the visitor with the paw pads facing out. Let the paw lead
          // the elbow back down as soon as the cat starts walking.
          arm.rotation.x = T.MathUtils.lerp(arm.rotation.x,.086,hello);
          arm.rotation.z = T.MathUtils.lerp(arm.rotation.z,1.934+.12*Math.sin(phase*3),hello);
          paw.rotation.x = T.MathUtils.lerp(paw.rotation.x,-.06,hello);
          paw.rotation.z = T.MathUtils.lerp(paw.rotation.z,.68+.20*Math.sin(phase*3-.71),hello);
        }
      } else if (this.basket && s<0) paw.rotation.y=0;
      const fold=this.skirt?.morphTargetInfluences;
      if(fold) fold[s<0?0:1]=T.MathUtils.smoothstep(lean-leg.rotation.x,.214,1.45)*(.89-.135*sit);
      if (!classic && !plush) {
        // Rest human elbows below the front edge of the face while inspecting a card.
        arm.rotation.x+=.846*sit*Math.max(mannerCard,mannerGun);
      }
      if (s === 1 && this.carrying && !seated) {
        arm.rotation.x = -1.59 + .055*swing;
        arm.rotation.z = .37;
        paw.rotation.x = -.24;
      }
      // Table manners: both hands up to hold the card, one hand bending to the glass, the right arm out with the gun.
      if (s === 1) {
        const [dx,dy,dz,ax,ay,az,px,pz]=sipPose[this.head.name as Avatar];
        const shrink=this.headScale-size;
        arm.position.set(shoulder.x+dx*mannerDrink, shoulder.y+(dy-.32*shrink)*mannerDrink,(dz-.59*shrink)*mannerDrink);
        arm.rotation.y = ay*mannerDrink;
        arm.rotation.x = T.MathUtils.lerp(arm.rotation.x,ax,mannerDrink) - mannerCard * 1.02 - mannerGun * 1.28;
        arm.rotation.z = T.MathUtils.lerp(arm.rotation.z,az,mannerDrink) - mannerCard * .34 - mannerGun * .06;
        paw.rotation.x = T.MathUtils.lerp(paw.rotation.x,px,mannerDrink) - mannerCard * .5 - mannerGun * .1;
        paw.rotation.z = T.MathUtils.lerp(paw.rotation.z,pz,mannerDrink);
      } else {
        arm.rotation.x += -mannerCard * 1.02 - mannerGun * 1.1;
        arm.rotation.z += mannerCard * .34;
        paw.rotation.x += -mannerCard * .5;
      }
      if (tuck && s>0) {
        arm.position.y+=.038*tuck;
        arm.rotation.x=T.MathUtils.lerp(arm.rotation.x,-1.611+.039*Math.sin(3*t),tuck);
        arm.rotation.z=T.MathUtils.lerp(arm.rotation.z,.609,tuck);
        paw.rotation.x=T.MathUtils.lerp(paw.rotation.x,-1.668,Math.sqrt(tuck));
        paw.rotation.z=T.MathUtils.lerp(paw.rotation.z,-.357,tuck);
      }
      if (penguin) {
        // Put the base of the glass on the tip of a raised flipper.
        paw.rotation.x*=.36;
      }
      if (this.snowcat) {
        // Tuck one paw under the tilted cheek, the other across the chest.
        const curl = s<0 ? nap : nap*.68;
        const rest = (1-Math.max(active, stow, mannerDrink, jump, run)) * (1-nap);
        if (!(s === 1 && this.carrying)) {
          arm.rotation.x -= rest*(.069+.202*sit);
          arm.rotation.z -= s*.16*sit*rest;
          paw.rotation.x += rest*.38;
        }
        paw.rotation.y = s === 1 && this.carrying ? 0 : -.86*s*rest;
        arm.rotation.x = T.MathUtils.lerp(arm.rotation.x, s<0 ? -1.863 : -1.392, curl);
        arm.rotation.z = T.MathUtils.lerp(arm.rotation.z, -s*.118, curl);
        paw.rotation.x = T.MathUtils.lerp(paw.rotation.x, -.825, curl);
        paw.rotation.z = T.MathUtils.lerp(paw.rotation.z, -s*.27, curl);
      }
      if (mannerGun > 0 && s === 1) {
        // Keep the wrist in front of the chest and below the chin, independent
        // of the idle arm pose of each costume.
        arm.rotation.x = T.MathUtils.lerp(arm.rotation.x, -1.72, mannerGun);
        arm.rotation.z = T.MathUtils.lerp(arm.rotation.z, .12, mannerGun);
        arm.position.z += .16 * mannerGun;
        paw.rotation.x = T.MathUtils.lerp(paw.rotation.x, -.23, mannerGun);
        paw.rotation.z = T.MathUtils.lerp(paw.rotation.z, 0, mannerGun);
      }
      if (mannerSlump > .01) { arm.rotation.x += mannerSlump * (.1 + s * .05); arm.rotation.z += s * mannerSlump * .1; }
      if (phone && !(s === 1 && this.carrying)) {
        const release = Math.max(fling, stow, s === 1 ? mannerDrink : 0);
        arm.rotation.x=T.MathUtils.lerp(-1.46,arm.rotation.x,release);
        arm.rotation.z=T.MathUtils.lerp(-s*.315,arm.rotation.z,release);
        paw.rotation.x=T.MathUtils.lerp(-.25,paw.rotation.x,release);
        paw.rotation.z*=release;
      }
    }
    // The night pose decays asymptotically. Blend the wave before copying the rig.
    if (headPose?.wave && !this.carrying && stow < .01) {
      const {arm,paw,s}=this.limbs[0];
      const wave=headPose.wave;
      arm.rotation.x=T.MathUtils.lerp(arm.rotation.x,-.2,wave);
      arm.rotation.y*=1-wave;
      arm.rotation.z=T.MathUtils.lerp(arm.rotation.z,s*(2.34+.19*Math.sin(t*15)),wave);
      paw.rotation.x=T.MathUtils.lerp(paw.rotation.x,-.28,wave);
      paw.rotation.z=T.MathUtils.lerp(paw.rotation.z,s*.42,wave);
    }
    const hemLift = this.walk ? .33*(1-sit) : rose ? .205*(1-sit) : 0;
    const hipHeight = penguin ? .445 : .793+hemLift;
    const bounce=this.walk ? -.14*drive-.085*greet : rose ? -.088*drive : drive*step*step*.068;
    const soleOffset=longLegs ? .004 : -.006;
    const hips=seated?0:Math.max(bounce-.082*bend,(reach-hipHeight+soleOffset)*(1-jump));
    for(const {leg,foot,s} of this.limbs) {
      leg.position.y=hipHeight+hips+(penguin ? .207 : plush ? -.126 : this.blushRig ? -.084 : 0)*sit;
      if (longLegs) {
        leg.position.x=(this.walk ? .136 : .169)*s;
        leg.position.z=-s*.044*restStep;
      } else if (this.basket) {
        leg.position.z=.057*s*relaxedPose;
        leg.rotation.z+=s*.045*relaxedPose;
        foot.rotation.y=s*.24*(1-sit);
      }
      if (penguin) {
        leg.position.z=.249*sit;
        leg.position.y+=Math.max(0,s*pass)*drive*.086;
      }
    }
    // Rotate about the belt, keeping the waist connected to the legs at full tilt.
    this.chest.position.set(0,-.8,0).applyQuaternion(this.chest.quaternion);
    this.chest.position.y+=.8+hips+hemLift+Math.sin(phase)*(longLegs ? .012:.023)-.049*impact;
    if (longLegs) {
      this.chest.position.x-=.022*greet+.012*pass*drive;
      if (this.skirt) {
        // The fabric follows the hips a fraction of a step later.
        this.skirt.rotation.y=-.084*step*drive-.045*pass*drive;
        this.skirt.rotation.z=.026*pass*drive;
      }
    }
    if (penguin) {
      this.chest.position.y+=.318*sit;
      this.chest.position.x-=.052*waddle;
    }
    if (this.curledTail) {
      this.curledTail.visible=seated;
      this.curledTail.rotation.x=.038*Math.sin(phase*.88);
    }
    if (this.basket?.visible) {
      // Transform the grip to actor space without inheriting the wrist's
      // rotation. Gravity keeps the handle upright while the load swings.
      const {paw, arm}=this.limbs[0];
      this.basket.position.set(0,-.291,.08).applyQuaternion(paw.quaternion).add(paw.position).multiply(arm.scale)
        .applyQuaternion(arm.quaternion).add(arm.position)
        .applyQuaternion(this.chest.quaternion).add(this.chest.position);
      this.basket.rotation.set(.21*pass*drive+.23*rise,.12+.05*Math.sin(phase),-.071+.08*step*drive);
    }
    if (this.extension?.visible) this.extension.follow(this.chest,this.head,length,dt);
    this.blushRig?.follow(phase,run,jump,relaxed ? 0 : blink);
    if (this.walk) {
      const hand=this.limbs[0].paw;
      const fingers=(hand.children[0] as T.Mesh).morphTargetInfluences!;
      fingers[0]=T.MathUtils.damp(fingers[0],seated ? 0 : 1,23,dt);
      this.walk.animate(hand,t,dt,idx,run,seated);
    }
    this.tail.visible=!seated;
    this.tail.position.y=(penguin ? .459 : .862)+hips;
    this.tail.rotation.set(.14*Math.sin(phase*1.85)+.25*jump-.12*impact,
      (.42*Math.sin(phase*1.74)+.38*drive*step)*(1-.81*nap),0);
    this.bubbles.forEach((p,i)=>{
      const u=(age-.078*i)/1.03;
      p.visible=gas>0 && u>=0 && u<1;
      if(!p.visible) return;
      p.position.set(.29+u*.97+.28*Math.sin(i*4),.76+u*1.37,.05-u*1.12+.26*Math.cos(i*3));
      p.scale.setScalar(.14+.27*Math.sin(Math.PI*u));
      p.material.opacity=.77*(1-u);
    });
  }

  dispose() {
    this.extension?.geometry.dispose();
    this.extension?.material.dispose();
    this.blushRig?.dispose();
    this.walk?.dispose();
    for(const p of this.bubbles) p.material.dispose();
  }
}
