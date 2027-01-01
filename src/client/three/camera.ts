import * as T from "three";
import { DECK, PADS } from "../../shared/parkour";
import { inBounds, type TavernMotion } from "../tavernMotion";

const clamp = T.MathUtils.clamp;
const dist = 17;
const flat = new T.Plane(new T.Vector3(0,1,0),0);
const felt = new T.Plane(flat.normal,-1.16);
const ray = new T.Raycaster();
const hit = new T.Vector3();
const targets = PADS.map(p=>new T.Sphere(new T.Vector3(p.x,DECK+p.h,p.z),p.r*1.1));
const dice = new T.Sphere(new T.Vector3(-1.18,1.27,1.825),.34);

export class View {
  readonly camera = new T.PerspectiveCamera(32,1,.15,55);
  yaw=0;
  following=false;
  private pitch=0;
  private zoom=1;
  private target = new T.Vector3(0,1,0);
  private abort=new AbortController();
  private fingers = new Map<number,T.Vector2>();
  private drag=false;
  private origin = new T.Vector2();
  private stage?:HTMLElement;
  private button:HTMLElement|null=null;
  private previousZoom=1;
  private seatAngle=0;

  constructor(private motion:TavernMotion,private destination:(x:number,z:number)=>void) {}

  seat() {
    return {x:.5+.372*Math.sin(this.seatAngle),y:.5-.372*Math.cos(this.seatAngle)};
  }

  bind(stage:HTMLElement,angle:number) {
    if (this.yaw===-this.seatAngle) this.yaw=-angle;
    this.seatAngle=angle;
    const play=stage.closest<HTMLElement>(".inn-play")!;
    this.button=play.querySelector("[data-camera=follow]");
    this.button?.setAttribute("aria-pressed",String(this.following));
    if(stage===this.stage) return;
    this.dispose();
    this.stage=stage;
    this.abort=new AbortController();
    const signal=this.abort.signal;
    play.addEventListener("click",e=>{
      if(this.drag && e.detail && stage.contains(e.target as Element) && !(e.target as Element).closest("button")){
        e.stopImmediatePropagation();
        this.drag=false;
        return;
      }
      const action=(e.target as Element).closest<HTMLElement>("[data-camera]")?.dataset.camera;
      if(action==="reset"||action==="follow" && this.following) this.reset();
      else if(action==="follow"){
        this.following=true;
        this.yaw=-this.seatAngle;
        this.pitch=-.18;
        this.zoom=2.05;
        this.button?.setAttribute("aria-pressed","true");
      } else if(action) this.changeZoom(action==="plus"?1.16:1/1.16);
    },{capture:true,signal});
    stage.addEventListener("wheel",e=>{
      if(!e.ctrlKey && document.body.scrollHeight > window.innerHeight+40 && !e.shiftKey) return;
      e.preventDefault();
      this.changeZoom(Math.exp(-e.deltaY*.0016));
    },{passive:false,signal});
    stage.addEventListener("pointerdown",e=>{
      if(e.button!==0 || (e.target as Element).closest("button")) return;
      const point=new T.Vector2(e.clientX,e.clientY);
      if(!this.fingers.size){
        this.drag=false;
        this.origin.copy(point);
      } else this.drag=true;
      this.fingers.set(e.pointerId,point);
      if(!(e.target as Element).closest(".player-card")) stage.setPointerCapture(e.pointerId);
    },{signal});
    stage.addEventListener("pointermove",e=>{
      const old=this.fingers.get(e.pointerId);
      if(!old) return;
      const next=new T.Vector2(e.clientX,e.clientY);
      if(!this.drag && next.distanceTo(this.origin)<6) return;
      this.drag=true;
      if(!stage.hasPointerCapture(e.pointerId)) stage.setPointerCapture(e.pointerId);
      if(this.fingers.size>1) {
        const other=Array.from(this.fingers.values()).find(v=>v!==old)!;
        this.changeZoom(next.distanceTo(other)/Math.max(1,old.distanceTo(other)));
      } else {
        this.yaw-=(next.x-old.x)*4.4/stage.clientWidth;
        this.pitch=clamp(this.pitch+(next.y-old.y)*2.1/stage.clientHeight,-.4,.55);
      }
      old.copy(next);
    },{signal});
    window.addEventListener("pointercancel",e=>this.fingers.delete(e.pointerId),{signal});
    window.addEventListener("pointerup",e=>{
      if(!this.fingers.delete(e.pointerId) || this.drag || !stage.contains(e.target as Element)) return;
      const card=(e.target as Element).closest(".player-card");
      if(card || (e.target as Element).closest("button"))return;
      this.walk(e.clientX,e.clientY);
    },{signal});
  }

  private changeZoom(factor:number){
    this.zoom=clamp(this.zoom*factor,this.following?1.35:.78,this.following?2.9:1.7);
  }

  reset(){
    this.following=false;
    this.button?.setAttribute("aria-pressed","false");
    this.yaw=-this.seatAngle;
    this.pitch=0;
    this.zoom=1;
  }

  private walk(x:number,y:number){
    ray.setFromCamera(new T.Vector2(x/innerWidth*2-1,1-y/innerHeight*2),this.camera);
    if (this.stage?.hasAttribute("data-roaming")) {
      const pad = targets.findIndex(target=>ray.ray.intersectsSphere(target));
      if (pad>=0) {
        this.motion.jumpTo(pad);
        return;
      }
    }
    if(ray.ray.intersectsSphere(dice)){
      this.stage?.closest(".inn-play")?.querySelector<HTMLButtonElement>("[data-gesture=dice]")?.click();
      return;
    }
    if(!ray.ray.intersectPlane(felt,hit))return;
    if(Math.hypot(hit.x,hit.z)>3 && !ray.ray.intersectPlane(flat,hit))return;
    const dest=inBounds(.5+hit.x/10,.5+hit.z/10);
    this.motion.walkTo(dest);
    this.destination((dest.x-.5)*10,(dest.y-.5)*10);
  }

  update(rect:DOMRect,focus:T.Vector3|undefined,dt:number){
    const {width:w,height:h}=rect;
    const mobile=w/h<1.1;
    const pitch=clamp((mobile?.82:.615)+this.pitch,.29,1.26);
    const k=1-Math.exp(-dt*10);
    if(this.following && focus) {
      this.target.lerp(new T.Vector3(focus.x,focus.y+1.27,focus.z),k);
    } else this.target.lerp(new T.Vector3(0,1,0),k);
    this.previousZoom+=(this.zoom-this.previousZoom)*k;
    if(Math.abs(this.zoom-this.previousZoom)<.001)this.previousZoom=this.zoom;
    const height=Math.max(mobile?8.45:7.94,10.32*h/w)/this.previousZoom;
    const cam=this.camera;
    cam.fov=T.MathUtils.radToDeg(2*Math.atan(.5*height/dist));
    cam.position.setFromSphericalCoords(dist,Math.PI/2-pitch,this.yaw).add(this.target);
    cam.lookAt(this.target);
    cam.setViewOffset(w,h,-rect.left,-rect.top,innerWidth,innerHeight);
    cam.updateMatrixWorld();
  }

  dispose(){
    this.abort.abort();
    this.fingers.clear();
    this.stage=undefined;
  }
}
