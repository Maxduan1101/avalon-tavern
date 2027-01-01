import * as T from "three";
import type { PlayerPublic } from "../../shared/game";
import { AVATARS, type Avatar, type TableGesture } from "../../shared/tavern";
import { inBounds, type TavernMotion } from "../tavernMotion";
import { Actor, costume } from "./actor";
import { batch, disposeAssets } from "./batch";
import { makeChair } from "./table";
import { contact, lightRoom } from "./stage";
import { Die } from "./die";
import { Course } from "./course";
import { DASH_MS, HOP_MS, DECK, PADS, padAt, advanceCourse } from "../../shared/parkour";
import type { TavernSound, TavernAction } from "../tavernSound";
import { View } from "./camera";
import "./world.css";

const pi = Math.PI;
const { clamp, smoothstep, lerp } = T.MathUtils;
const point = new T.Vector3();
const floor = (x:number,z:number) => DECK*(1-smoothstep(Math.hypot(x,z),2.91,3.64));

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
  trail: T.Group;
};

function streaks() {
  const group=new T.Group();
  const shape=new T.ConeGeometry(.05,1,5).rotateX(Math.PI/2);
  for (let i=0;i<5;i++) {
    const paint=new T.MeshBasicMaterial({color:i%2?0xffcc68:0xb9fff4});
    const streak=new T.Mesh(shape,paint);
    streak.position.set((i%2?1:-1)*(.17+.09*i),.32+(i%3)*.34,-.69-i*.025);
    streak.scale.set(1,1,.69+.145*i);
    group.add(streak);
  }
  group.visible=false;
  return group;
}

export class World {
  private scene=new T.Scene();
  private course=new Course();
  private next=0;
  private status?:HTMLElement;
  private gpu:T.WebGLRenderer;
  private walls:T.Object3D[]=[];
  private chair=batch(makeChair());
  private shade=contact();
  private chairs:T.Group[]=[];
  private wardrobe=new Map<Avatar,ReturnType<typeof costume>>();
  private guests=new Map<string,Guest>();
  private seats:HTMLElement[]=[];
  private center?:HTMLElement;
  private stage?:HTMLElement;
  private me="";
  private view:View;
  private frame=0;
  private last=0;
  private width=0;
  private height=0;
  private marker=new T.Mesh(new T.RingGeometry(.206,.253,30),new T.MeshBasicMaterial({color:0xffdd8c,side:T.DoubleSide}));
  private sparks:T.Points;
  private previousPhase="";
  private candle=new T.PointLight(0xffa836,.88,2,1.5);
  private reduced=matchMedia("(prefers-reduced-motion: reduce)").matches;
  private host?:HTMLElement;
  private disposed=false;

  constructor(private motion:TavernMotion, private fallback:()=>void, canvas:HTMLCanvasElement,private sound:TavernSound) {
    const mobile=matchMedia("(pointer:coarse)").matches;
    const context=canvas.getContext("webgl2");
    if(!context) throw Error("WebGL2 unavailable");
    this.gpu=new T.WebGLRenderer({ canvas,context,alpha:false,antialias:true });
    canvas.addEventListener("webglcontextlost",()=>{ if(!this.disposed)this.fallback(); });
    this.gpu.setPixelRatio(Math.min(devicePixelRatio,mobile?1.65:1.5));
    this.gpu.shadowMap.enabled=!mobile;
    this.gpu.shadowMap.type=T.PCFShadowMap;
    this.scene.background=new T.Color(0x20131b);
    this.scene.fog=new T.Fog(0x26101a,19,30);
    this.walls=lightRoom(this.scene);
    this.course.root.visible=false;
    this.scene.add(this.course.root);
    const dust=new T.BufferGeometry();
    const specks=Array.from({length:84},()=>[Math.random()*11-5.5,Math.random()*4,Math.random()*11-5.5]);
    dust.setAttribute("position",new T.Float32BufferAttribute(specks.flat(),3));
    this.sparks=new T.Points(dust,new T.PointsMaterial({size:.027,color:0xffd791,transparent:true,opacity:.55,depthWrite:false}));
    this.marker.visible=false;
    this.marker.rotation.x=-pi/2;
    this.candle.position.set(-2,1.94,-.9);
    this.scene.add(this.marker,this.sparks,this.candle);
    this.view=new View(motion,(x,z)=>{
      this.marker.position.set(x,floor(x,z)+.055,z);
      this.marker.visible=true;
    });
    this.frame=requestAnimationFrame(this.paint);
  }

  private remove(id:string,g:Guest){
    this.scene.remove(g.actor.root,g.shadow,g.die.root);
    g.actor.dispose();
    disposeAssets(g.die.root,g.trail);
    this.guests.delete(id);
  }

  bind(host:HTMLElement,stage:HTMLElement|null,me:string,players:PlayerPublic[]){
    this.host=host;
    const room=host.parentElement!;
    if(!stage || !stage.offsetWidth){
      room.removeAttribute("data-world");
      this.stage=undefined;
      this.view.dispose();
      return;
    }
    this.stage=stage;
    this.status=stage.querySelector<HTMLElement>(".inn-course") ?? undefined;
    this.center=stage.querySelector<HTMLElement>(".inn-center")!;
    this.me=me;
    if(host.firstChild!==this.gpu.domElement)host.replaceChildren(this.gpu.domElement);
    this.seats=Array.from(stage.querySelectorAll<HTMLElement>(".inn-seat"));
    for(const [id,g] of this.guests)if(!players.find(p=>p.id===id && (p.avatar??AVATARS[p.position%10])===g.avatar)) this.remove(id,g);
    const count=this.seats.length;
    if(this.chairs.length!==count) {
      for(const chair of this.chairs) this.scene.remove(chair);
      this.chairs=this.seats.map((_,i)=>{
        const chair=this.chair.clone(), angle=2*pi*i/count;
        chair.position.set(3.72*Math.sin(angle),0,-3.72*Math.cos(angle));
        chair.rotation.y=-angle;
        const shade=this.shade.clone();
        shade.position.y=.014;
        chair.add(shade);
        this.scene.add(chair);
        return chair;
      });
    }
    players.forEach((player,i)=>{
      const angle=2*pi*i/count;
      let guest=this.guests.get(player.id);
      if(!guest) {
        const avatar=player.avatar??AVATARS[player.position%10];
        if(!this.wardrobe.has(avatar))this.wardrobe.set(avatar,costume(avatar));
        const actor=new Actor(this.wardrobe.get(avatar)!);
        guest={actor,avatar,shadow:this.shade.clone(),die:new Die(),angle,speed:0,yaw:-angle,seated:true,step:0,lift:0,trail:streaks()};
        actor.root.add(guest.trail);
        this.guests.set(player.id,guest);
        this.scene.add(actor.root,guest.shadow,guest.die.root);
      }
      guest.angle=angle;
    });
    this.view.bind(stage,this.guests.get(me)?.angle??0);
    if(room.dataset.phase!==this.previousPhase){
      this.previousPhase=room.dataset.phase??"";
      this.view.reset();
    }
    this.motion.world=this.view;
    room.dataset.world="3d";
    this.draw(performance.now());
  }

  play(id:string,action:TavernAction) {
    if (!this.sound.enabled) return;
    const guest=this.guests.get(id);
    if (!guest) return;
    const pos=guest.actor.root.position;
    const local=this.guests.get(this.me)?.actor.root.position;
    const dist=local ? pos.distanceTo(local) : 5;
    const pan=point.copy(pos).project(this.view.camera).x;
    const onPad=padAt({x:.5+pos.x/10,y:.5+pos.z/10})>=0;
    const surface=onPad ? "crate" : Math.hypot(pos.x,pos.z)<2.7 ? "felt" : "wood";
    const own=id===this.me;
    this.sound.play(action,{surface,pan:pan*(own ? .25 : .86),speed:guest.speed,
      gain:own ? 1 : (action==="step" ? .36 : .67)/(1+.17*dist)});
  }

  private updateCourse(now:number) {
    const active=!!this.motion.pose(this.me)?.position;
    if (!active) this.next=0;
    // Keep challenges personal. A seated voter always has a clear table.
    this.course.root.visible=active;
    if (active) this.course.update(now,this.next,this.reduced);
    const el=this.status;
    if (!el || el.dataset.next===String(this.next)) return;
    el.dataset.next=String(this.next);
    el.querySelector("strong")!.textContent=this.next===3?"挑战完成":"跳台挑战";
    el.querySelector("span")!.textContent=this.next===3?"跳回 1 号再来":"依次跳上亮台";
    el.querySelectorAll("b").forEach((badge,i)=>{
      badge.dataset.state=i<this.next?"done":i===this.next?"next":"waiting";
    });
  }

  gesture({playerId,gesture,value}:TableGesture) {
    const g=this.guests.get(playerId);
    if(!g)return;
    const now=performance.now();
    g.actor.gesture(gesture,now);
    if(gesture==="dice" && value && value>=1 && value<=6){
      const start=g.actor.root.position.clone();
      start.y+=1.79*g.actor.root.scale.y;
      g.die.roll(start,g.angle,value,now);
    }
  }

  private paint=(now:number)=>{
    if(this.disposed)return;
    this.frame=requestAnimationFrame(this.paint);
    if(document.hidden || !this.stage?.isConnected || now-this.last<1000/40) return;
    try { this.draw(now); } catch(error) { console.warn("3D scene unavailable",error); this.fallback(); }
  };

  private draw(now:number){
    const stage=this.stage!;
    const rect=stage.getBoundingClientRect();
    if(!rect.width || rect.bottom<0 || rect.top>innerHeight)return;
    if(this.width!==innerWidth || this.height!==innerHeight){
      this.width=innerWidth;
      this.height=innerHeight;
      this.gpu.setSize(this.width,this.height,false);
    }
    const dt=clamp((now-this.last)*.001,.001,.07);
    this.last=now;
    const mine=this.guests.get(this.me);
    this.view.update(rect,mine?.actor.root.position,dt);
    const cam=this.view.camera;
    const offsetX=this.width*.5-rect.x, offsetY=this.height*.5-rect.y;
    for(const wall of this.walls)wall.visible=cam.position.dot(wall.position)<34;
    this.sparks.visible=!this.reduced;
    this.candle.intensity=this.reduced?.7:.75+.12*Math.sin(now*.009)+.07*Math.sin(now*.021);
    this.sparks.position.y=Math.sin(now*.0008)*.14;
    this.sparks.rotation.y=now*.000031;
    const roaming=!!this.motion.pose(this.me)?.position;
    let obscure=this.view.following || roaming;
    const middle=point.set(0,1.19,0).project(cam);
    const cx=offsetX+middle.x*this.width*.5,cy=offsetY-middle.y*this.height*.5;
    this.center!.style.left=cx+"px";
    this.center!.style.top=cy+"px";
    this.seats.forEach((seat,i)=>{
      const id=seat.dataset.playerId;
      if(!id)return;
      const g=this.guests.get(id);
      if(!g)return;
      const pos=g.actor.root.position;
      const anchor=this.chairs[i].position;
      const pose=this.motion.pose(id);
      const u=clamp((now-(pose?.jumpAt??-Infinity))/HOP_MS,0,1);
      const dashTime=clamp((now-(pose?.dashAt??-Infinity))/DASH_MS,0,1);
      const dash=Math.sin(Math.PI*dashTime);
      const jump=4*u*(1-u);
      const seated=!pose?.position;
      if(seated){
        pos.copy(anchor);
        g.yaw=-g.angle;
        g.speed=0;
        g.step=0;
      } else {
        const p=inBounds(pose.position!.x,pose.position!.y);
        const x=(p.x-.5)*10,z=(p.y-.5)*10;
        if(g.seated)pos.copy(anchor);
        const dx=x-pos.x,dz=z-pos.z,d=Math.hypot(dx,dz);
        if(d>.006)g.yaw=Math.atan2(dx,dz);
        const ease=1-Math.exp(-dt*(id===this.me?36:19));
        g.speed=lerp(g.speed,clamp(d*ease/dt/3.8,0,1),1-Math.exp(-dt*14));
        pos.x=lerp(pos.x,x,ease);
        pos.z=lerp(pos.z,z,ease);
        if(id===this.me && this.marker.visible && Math.hypot(pos.x-this.marker.position.x,pos.z-this.marker.position.z)<.15)this.marker.visible=false;
      }
      const pad=pose?.position && roaming ? padAt(pose.position) : -1;
      const floorY=seated ? 0 : floor(pos.x,pos.z);
      const level=pad>=0 ? DECK+PADS[pad].h+.04 : floorY;
      if (pose?.jumpAt!==undefined && u<1 && g.airborne!==pose.jumpAt) {
        g.lift=g.seated ? 0 : pos.y;
        g.airborne=pose.jumpAt;
      }
      if (g.airborne!==undefined && u>=1) {
        if (pose?.jumpAt!==undefined && now-g.airborne<HOP_MS+350) {
          const next=id===this.me ? advanceCourse(this.next,pad) : this.next;
          if (next!==this.next) {
            this.next=next;
            this.play(id,next===PADS.length?"finish":"stamp");
          } else this.play(id,"land");
        }
        g.airborne=undefined;
      }
      if (seated) pos.y=jump*.81;
      else if (u<1) {
        // Start at the launch height and descend onto the new surface.
        pos.y=Math.max(floorY,lerp(g.lift,level,smoothstep(u,.36,1)))+jump*1.04;
      } else if (g.seated) pos.y=level;
      else pos.y=Math.max(level,pos.y-6.5*dt);
      g.seated=seated;
      if (!seated && u>=1 && dash===0 && g.speed>.12) {
        g.step+=dt*g.speed;
        if (g.step>=.215) { this.play(id,"step"); g.step%=.215; }
      }
      g.trail.visible=!this.reduced && dash>.04 && !seated;
      g.trail.scale.z=.55+dash*1.15;
      // Leave room for the obstacles and other runners on the tabletop.
      const scale=seated?1:lerp(.58,.83,smoothstep(Math.hypot(pos.x,pos.z),2.65,3.8));
      g.actor.root.scale.setScalar(scale);
      g.shadow.visible=!seated;
      g.shadow.position.set(pos.x,level+.015,pos.z);
      g.shadow.scale.setScalar((.65-jump*.18)*scale);
      const selected=seat.firstElementChild!.classList.contains("selected");
      g.actor.animate(now,dt,i,seated,g.yaw,g.speed,jump,Number(selected || seat.matches(":hover")),dash);
      g.die.update(now);
      // Keep the selectable seat in place even when its guest is elsewhere.
      const projected=point.set(anchor.x,1.7,anchor.z).project(cam);
      const sx=offsetX+projected.x*this.width*.5,sy=offsetY-projected.y*this.height*.5;
      const limit=Math.min(rect.width*.092,64);
      const hide=sx<-20||sx>rect.width+20||sy<0||sy>rect.height || (this.view.following && (id!==this.me || !seated));
      seat.hidden=hide;
      seat.classList.toggle("inn-nearby",this.view.following);
      if(hide && seated)return;
      seat.style.left=clamp(sx,limit,rect.width-limit)+"px";
      seat.style.top=sy+"px";
      const tagY=point.set(anchor.x,1.27,anchor.z).project(cam);
      const side=Math.sin(g.angle+this.view.yaw);
      const push=side*Math.pow(Math.abs(side),5)*Math.min(rect.width*.05,65);
      const labelX=clamp(sx+push,limit,rect.width-limit)-clamp(sx,limit,rect.width-limit);
      seat.style.setProperty("--label-x",Math.round(labelX)+"px");
      seat.style.setProperty("--label-y", Math.round(offsetY-tagY.y*this.height*.5-sy+5)+"px");
      if(pose?.pawn && !seated){
        const walker=point.set(pos.x,pos.y+.48,pos.z).project(cam);
        const x=offsetX+walker.x*this.width*.5,y=offsetY-walker.y*this.height*.5;
        pose.pawn.style.left=x+"px";
        pose.pawn.style.top=y+"px";
        if(Math.abs(cx-x)<rect.width*.124 && y>cy-35 && y<cy+rect.height*.34)obscure=true;
      }
    });
    if(mine?.seated || !this.motion.destination)this.marker.visible=false;
    this.marker.scale.setScalar(1+.18*Math.sin(now*.013));
    this.updateCourse(now);
    this.center!.classList.toggle("inn-offset",obscure);
    this.gpu.render(this.scene,cam);
  }

  dispose(){
    this.disposed=true;
    cancelAnimationFrame(this.frame);
    this.view.dispose();
    this.motion.world=undefined;
    this.host?.parentElement?.removeAttribute("data-world");
    this.host?.replaceChildren();
    disposeAssets(this.scene,this.chair,this.shade,...Array.from(this.wardrobe.values()).flatMap(outfit=>Object.values(outfit)));
    this.scene.traverse(node=>{if(node instanceof T.DirectionalLight)node.shadow.dispose();});
    this.gpu.dispose();
    this.gpu.forceContextLoss();
  }
}
