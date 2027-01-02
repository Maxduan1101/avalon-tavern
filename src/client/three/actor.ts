import * as T from "three";
import type { Avatar, Gesture } from "../../shared/tavern";
import { makeTail } from "./tail";
import { makeHead } from "./heads";
import { dressCozy } from "./cozyHeads";
import { dressStreet } from "./streetHeads";
import { fumoBody } from "./fumo";
import { animateHair, mikuBody } from "./miku";
import { batch } from "./batch";

const dye: Record<Exclude<Avatar, "ice" | "twin">, [number, number, number]> = {
  moss:[0x252432,0x729844,0x201f2b], bun:[0xb0b6d9,0xe7e7f7,0xffdfcb],
  kid:[0x426292,0x284470,0xffc299], phone:[0xf2f1ef,0xd2d7e0,0xffd3b4],
  pig: [0xab233a,0xffdd91,0xffac97], frog: [0x105c56,0xfdb83c,0x8ec947],
  cat: [0x543c94,0x55e4d4,0x383246], fox: [0x195266,0xffb02c,0x502b28],
  panda: [0x944038,0xe9c068,0x262436], rabbit: [0xb94261,0xffe1a0,0xffeee3],
  shark: [0x21436a,0xe53421,0x528bc4], owl: [0x3e664a,0xfebe49,0xb56732],
  dog: [0x254574,0xe23622,0xe8ac52], goat: [0x285c65,0xc86b26,0x463539],
};
const ball = new T.SphereGeometry(1,20,14), gem = new T.OctahedronGeometry(), stud = new T.SphereGeometry(1,9,6), disc = new T.CylinderGeometry(1,1,1,24);
const dark = 0x321e25, gold = 0xffbf48;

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

function part(g:T.Group, color:number, x:number,y:number,z:number, w:number,h:number,d:number, shape:T.BufferGeometry=ball) {
  const p = new T.Mesh(shape,new T.MeshStandardMaterial({color,metalness:color===gold?.35:0}));
  p.scale.set(w,h,d);
  p.position.set(x,y,z);
  g.add(p);
  return p;
}


/** Table manners layered over the ordinary walk/sit animation. */
export type TablePose = "bow" | "raise" | "card" | "drink" | "gun" | "slump";

function body(avatar: Exclude<Avatar, "ice" | "twin">) {
  const [cloth,trim,fur] = dye[avatar];
  const coat = new T.Group();
  part(coat,cloth,0,1.06,0,.424,.455,.349);
  const human = ["kid","phone","bun"].includes(avatar);
  if (avatar==="kid" || avatar==="phone") dressStreet(coat,avatar);
  else if (avatar==="moss" || avatar==="bun") dressCozy(coat,avatar);
  else {
    part(coat,trim,0,1.36,0,.441,.148,.372);
    part(coat,dark,0,.869,0,.41,.122,.34,disc);
    part(coat,gold,0,.869,.334,.098,.072,.036);
    part(coat,gold,0,1.285,.368,.094,.1,.051);
    part(coat,0x20c3b4,0,1.285,.408,.058,.063,.031);
    for(const y of [1.02,1.13]) part(coat,gold,0,y,.35,.033,.032,.017);
    for (const s of [-1,1]) {
      part(coat,cloth,.188*s,1.011,-.304,.267,.419,.145).rotation.z=s*.21;
      part(coat,trim,.177*s,1.184,-.387,.051,.258,.065).rotation.z=s*.51;
    }
    // Distinct collar silhouettes are still legible at the far side of a full table.
    for (const s of [-1,1]) {
      const cape=avatar==="pig" || avatar==="goat";
      if(cape) {
        for(let i=0;i<6;i++){
          const a=i*.28+.21;
          part(coat,0xffe6c2,s*.444*Math.sin(a),1.262+.063*i/5, .354*Math.cos(a),.097,.094,.098,stud);
        }
        for(let i=0;i<3;i++)part(coat,gold,s*(.11+i*.076),1.109+i*.031,.335-.046*i,.024,.021,.026,stud);
      } else if(avatar==="cat" || avatar==="owl" || avatar==="rabbit"){
        part(coat,trim,s*.143,1.259,.352,.117,.089,.039).rotation.z=s*.34;
        part(coat,trim,s*.102,1.159,.359,.046,.088,.025).rotation.z=s*.6;
        part(coat,gold,s*.252,1.015,.291,.033,.052,.019,gem);
      } else {
        part(coat,trim,s*.177,1.225,.292,.172,.068,.072).rotation.z=s*.53;
        part(coat,gold,s*.326,1.318,.132,.144,.062,.148);
        part(coat,0xf7dab6,s*.217,.879,.283,.031,.082,.019);
      }
      part(coat,gold,s*.133,.732,.287,.034,.046,.026,gem);
      part(coat,trim,s*.16,.752,.237,.179,.024,.074).rotation.y=s*.38;
    }
    part(coat,0xaf3c1c,0,.866,.366,.047,.044,.011,gem);
  }
  const sleeve = new T.Group(), mitten = new T.Group();
  part(sleeve,cloth,0,-.148,0,.164,.255,.166);
  part(sleeve,trim,0,-.242,0,.162,.035,.162,disc);
  part(mitten,cloth,0,-.052,0,.146,.128,.148);
  part(mitten,trim,0,-.108,0,.16,.104,.16,disc);
  if (!human) part(mitten,gold,0,-.07,0,.165,.024,.165,disc);
  if (avatar==="bun") {
    part(mitten,cloth,0,-.181,0,.188,.17,.187);
    part(mitten,trim,0,-.276,0,.171,.059,.17,disc);
  }
  part(mitten,fur,0,-.232,.011,.153,.144,.156);
  part(mitten,fur,.116,-.211,.092,.076,.084,.078);
  for (const n of [-1,0,1]) {
    part(mitten,fur,n*.082,-.327+.024*Math.abs(n),.057,.068,.084,.08,stud);
    if (!human) part(mitten,0xf8a58a,n*.082,-.349+.024*Math.abs(n),.127,.029,.031,.019,stud);
  }
  if (!human) part(mitten,0xffbaa5,0,-.239,.158,.062,.046,.014,stud);
  const thigh = new T.Group(), boot = new T.Group();
  part(thigh,0x392939,0,-.15,0,.155,.265,.155);
  part(boot,dark,0,-.168,0,.147,.297,.14);
  part(boot,human?trim:0x84462a,0,-.093,0,.16,.095,.16,disc);
  part(boot,gold,0,-.087,.158,.056,.043,.018);
  part(boot,dark,0,-.346,.073,.178,.131,.26);
  part(boot,human?0xffebde:0x1d141a,0,-.422,.072,.179,.057,.248);
  part(boot,human?cloth:0xb96438,0,-.281,.219,.122,.038,.071);
  return {coat, sleeve, hand:mitten, thigh, boot};
}

type Outfit = ReturnType<typeof body> & {leftSleeve?:T.Group; skirt?:T.Mesh};

export function costume(avatar:Avatar) {
  const outfit: Outfit = avatar === "ice" ? fumoBody() : avatar === "twin" ? mikuBody() : body(avatar);
  const head = makeHead(avatar);
  head.name = avatar;
  const joints = head.children.filter(({userData: part}) =>
    part.blink || part.wiggle || part.eye || part.mouth || part.ponytail);
  for (const joint of joints) {
    head.remove(joint);
    batch(joint as T.Group, true, joint.userData.wiggle || joint.userData.ponytail ? headFinish : undefined);
    joint.userData.rest = joint.rotation.z;
  }
  batch(head, true, headFinish);
  for (const joint of joints) head.add(joint);
  for (const part of [outfit.coat, outfit.sleeve, outfit.leftSleeve, outfit.thigh]) {
    if (part) batch(part, true, clothFinish);
  }
  batch(outfit.hand);
  batch(outfit.boot);
  return { head, tail:makeTail(avatar), ...outfit };
}

export class Actor {
  root = new T.Group();
  private chest = new T.Group();
  private head:T.Group;
  private skirt?:T.Mesh;
  private lead=1;
  private tail:T.Group;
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
  grip(position: T.Vector3) {
    const paw = this.limbs[1].paw;
    return paw.localToWorld(position.set(0,-.426,.086));
  }
  private pose: Record<TablePose, number> = { bow: 0, raise: 0, card: 0, drink: 0, gun: 0, slump: 0 };

  constructor(outfit:ReturnType<typeof costume>) {
    this.root.add(this.chest);
    this.head = outfit.head.clone();
    this.tail=outfit.tail.clone();
    this.tail.position.set(0,.862,-.313);
    this.root.add(this.tail);
    this.chest.add(outfit.coat.clone(),this.head);
    if (outfit.skirt) {
      this.skirt = outfit.skirt.clone();
      this.chest.add(this.skirt);
    }
    const plush = this.head.name === "ice", miku = this.head.name === "twin";
    this.head.position.set(0, miku ? 2.066 : plush ? 1.942 : 1.99, .015);
    this.head.scale.setScalar(miku ? 1.136 : plush ? 1.215 : 1.16);
    for (const s of [-1,1]) {
      const sleeve = s === 1 && outfit.leftSleeve ? outfit.leftSleeve : outfit.sleeve;
      const arm=sleeve.clone(), leg=outfit.thigh.clone(), foot=outfit.boot.clone();
      arm.position.set((miku ? .287 : .399)*s, miku ? 1.251 : 1.266, 0);
      const paw=outfit.hand.clone();
      paw.position.y=-.279;
      paw.scale.x=-s;
      arm.add(paw);
      leg.position.set((miku ? .137 : .184)*s,.793,0);
      foot.position.set(0,-.32,0);
      leg.add(foot);
      this.root.add(leg);
      this.chest.add(arm);
      this.limbs.push({s,arm,shoulder:arm.position.clone(),paw,leg,foot});
    }
    for (let i=0;i<6;i++) {
      const puff=new T.Mesh(ball,new T.MeshBasicMaterial({color:i%2?0xc7ed5a:0x90d24a,transparent:true,depthWrite:false}));
      this.root.add(puff);
      this.bubbles.push(puff);
    }
  }

  gesture(action:Gesture,now:number) {
    this.action=action;
    this.started=now;
  }

  /** Which table manner the actor should hold. Only one at a time; transitions blend. */
  manner(style?: TablePose) {
    this.style = style;
  }

  animate(now:number,dt:number,idx:number,seated:boolean,yaw:number,speed:number,jump:number,interest:number) {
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
    const mannerBow = this.pose.bow, mannerCard = this.pose.card, mannerDrink = this.pose.drink, mannerGun = this.pose.gun, mannerSlump = this.pose.slump;
    const active=Math.max(0, Math.min(1,age*6,(1.48-age)*5));
    const gas=this.action==="fart"?active:0;
    const toss=this.action==="dice"?active:0;
    this.angle += Math.atan2(Math.sin(yaw-this.angle),Math.cos(yaw-this.angle))*(seated?1:1-Math.exp(-dt*15));
    this.root.rotation.y=this.angle;
    this.look=T.MathUtils.lerp(this.look,interest,1-Math.exp(-dt*9));

    const run=seated?0:T.MathUtils.clamp(speed,0,1);
    this.stride += dt*run*14.8*(1-.76*jump);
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
    const roll=gas*.2+Math.sin(phase)*.023+step*drive*.046-this.lead*.05*jump;
    const fold = mannerBow * 1.02 + mannerSlump * 1.35;
    this.chest.rotation.set(lean+gas*.264+fold+.14*mannerGun,step*drive*.085,roll,"YXZ");
    const phone=this.head.name==="phone", cuddle=this.head.name==="bun";
    const plush=this.head.name==="ice";
    const miku=this.head.name==="twin";
    const tilt=miku ? -.114 : plush ? -.082 : phone ? .17 : cuddle ? -.08 : this.head.name==="moss" ? -.038 : -.20;
    this.head.rotation.set(
      tilt-.11*this.look+.046*Math.cos(phase)-lean*.73-.29*rise+.076*impact
        +mannerBow * .62 - mannerCard * .1 + mannerDrink * -.105 + mannerGun * -.22 + mannerSlump * .55,
      .17*Math.sin(phase*.62)*(1-.74*run)*(1-mannerDrink)+.10*mannerDrink-.1*step*drive - mannerCard * .08 - mannerSlump * .5,
      (miku ? -.008-.105*toss : plush ? .019 : 0)+.043*Math.sin(phase*.86)+this.lead*jump*(.163-.07*run)-roll*.4 - mannerSlump * .3,
    );
    const blink=Math.abs(((t+.67*idx)%(3.9+.23*(idx%5)))-.8);
    const wink=miku && (jump>.48 || toss>.74);
    for (const joint of this.head.children) {
      if(joint.userData.eye) {
        const shut=wink ? joint.userData.eye>0 : blink<.062;
        joint.visible=shut===joint.userData.closed;
      }
      if(joint.userData.mouth) joint.visible=joint.userData.mouth===(wink ? "laugh" : "smile");
      if(joint.userData.ponytail) animateHair(joint,dt,phase,run,jump,rise,impact,sit,this.head.rotation);
      if(joint.userData.blink) joint.scale.y=Math.min(1,.05+blink*10);
      if(joint.userData.wiggle) joint.rotation.z=joint.userData.rest+Math.sign(joint.position.x||1)*(
        .041*Math.sin(phase)+.16*jump+.19*rise+.13*drive*pass-.14*impact);
    }

    let reach=0;
    for(const {s,arm,shoulder,paw,leg,foot} of this.limbs) {
      const swing=s*step*drive, recovery=drive*Math.max(0,-s*pass);
      const front=s===this.lead;
      leg.rotation.x=-(plush ? 1.535 : 1.45)*sit+.565*swing-.38*recovery-.84*bend
        +jump*(front?-1.12:.12);
      foot.rotation.x=(plush ? .018 : 1.4)*sit+.12*drive+.92*recovery+1.46*bend
        +jump*(front?.68:1.02);
      // Project the boot sole onto the ground, including its rounded toe. This
      // also lets the hips sink naturally as both knees flex on landing.
      const pitch=foot.rotation.x+leg.rotation.x;
      const c=Math.cos(pitch), sn=Math.sin(pitch);
      const shin = .32*Math.cos(leg.rotation.x);
      reach = Math.max(reach, miku
        ? shin + (.462*c + .054*sn + Math.hypot(.018*c, .17*sn))
        : shin + .422*c + .072*sn + Math.hypot(.057*c, .248*sn));

      const fling=s===-1?toss*Math.sin(Math.min(1,age*1.55)*Math.PI)*(miku?1-jump:1):0;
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
      if(miku) {
        arm.rotation.x+=.693*sit+.225*(1-sit)*(1-drive)*(1-jump);
        paw.rotation.x+=.136*(1-sit)*(1-drive)*(1-jump);
        arm.rotation.z+=s*(.063-.262*sit+.126*jump+fling*1.16);
        if(s===-1) arm.rotation.x+=fling*.44;
        leg.rotation.z=s*.052*sit;
        const fold=this.skirt?.morphTargetInfluences;
        if(fold) fold[s<0?0:1]=T.MathUtils.smoothstep(lean-leg.rotation.x,.214,1.45)*(.89-.135*sit);
      }
      if (s === 1 && this.carrying && !seated) {
        arm.rotation.x = -1.59 + .055*swing;
        arm.rotation.z = .37;
        paw.rotation.x = -.24;
      }
      // Table manners: both hands up to hold the card, one hand bending to the glass, the right arm out with the gun.
      if (s === 1) {
        // Bring the shoulder forward and across the chest as the cup meets the mouth.
        arm.position.set(shoulder.x-.064*mannerDrink,shoulder.y+.064*mannerDrink,.18*mannerDrink);
        arm.rotation.y = -.39 * mannerDrink;
        arm.rotation.x = T.MathUtils.lerp(arm.rotation.x, -1.88, mannerDrink) - mannerCard * 1.02 - mannerGun * 1.28;
        arm.rotation.z = T.MathUtils.lerp(arm.rotation.z, -.085, mannerDrink) - mannerCard * .34 - mannerGun * .06;
        paw.rotation.x = T.MathUtils.lerp(paw.rotation.x, -.21, mannerDrink) - mannerCard * .5 - mannerGun * .1;
      } else {
        arm.rotation.x += -mannerCard * 1.02 - mannerGun * 1.1;
        arm.rotation.z += mannerCard * .34;
        paw.rotation.x += -mannerCard * .5;
      }
      if (mannerSlump > .01) { arm.rotation.x += mannerSlump * (.1 + s * .05); arm.rotation.z += s * mannerSlump * .1; }
      // Leave one hand on the phone or cushion even when throwing a die.
      if ((phone || cuddle) && !(s === 1 && this.carrying)) {
        arm.rotation.x = T.MathUtils.lerp(phone ? -1.6 : -1.69,arm.rotation.x,fling);
        arm.rotation.z = T.MathUtils.lerp(-s*(phone ? .38 : .42),arm.rotation.z,fling);
        paw.rotation.x = T.MathUtils.lerp(phone ? -.25 : -.09,paw.rotation.x,fling);
        paw.rotation.z *= fling;
      }
    }
    const bounce=drive*step*step*.068;
    const hips=seated?0:Math.max(bounce-.082*bend,(reach-.799)*(1-jump));
    for(const {leg} of this.limbs) leg.position.y=.793+hips-(plush ? .126 : miku ? .084 : 0)*sit;
    // Rotate about the belt, keeping the waist connected to the legs at full tilt.
    this.chest.position.set(0,-.8,0).applyQuaternion(this.chest.quaternion);
    this.chest.position.y+=.8+hips+Math.sin(phase)*.023-.049*impact;
    this.tail.visible=!seated;
    this.tail.position.y=.862+hips;
    this.tail.rotation.set(.14*Math.sin(phase*1.85)+.25*jump-.12*impact,
      .42*Math.sin(phase*1.74)+.38*drive*step,0);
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
    for(const p of this.bubbles) p.material.dispose();
  }
}
