import * as T from "three";
import { Actor as AnimalActor, OutfitLibrary } from "./animalActor";
import { isAnimal, type Avatar } from "../../shared/tavern";
import { Actor, costume } from "./actor";
import { lightRoom, contact } from "./stage";
import { display, renderRatio, shadowsOn } from "../display";
import { disposeAssets } from "./batch";

// The selected costume is the actual in-game rig. Drag to see the back or tap to hop.
export function preview(host:HTMLElement,canvas:HTMLCanvasElement) {
  const gl=canvas.getContext("webgl2");
  if(!gl) { host.dataset.preview="flat"; return; }
  const gpu=new T.WebGLRenderer({canvas,context:gl,antialias:true,alpha:false});
  gpu.toneMapping=T.ACESFilmicToneMapping;
  const coarse=matchMedia("(pointer: coarse)").matches;
  gpu.toneMappingExposure=1.03*display.brightness/100;
  gpu.shadowMap.enabled=shadowsOn(display,coarse);
  gpu.shadowMap.type=T.PCFShadowMap;
  const scene=new T.Scene(),cam=new T.PerspectiveCamera(36,1,.1,35);
  scene.background=new T.Color(0x0b1826);
  scene.fog=new T.Fog(0x1a334b,8.25,19);
  const {walls,key}=lightRoom(scene);
  for (const wall of walls)wall.visible=wall.userData.wall!=="south";
  const backdrop=new T.DirectionalLight(0xffdfbf,.93);
  backdrop.position.set(2,1,3);
  scene.add(backdrop);
  const models=new Map<Avatar,Actor | AnimalActor>();
  const library=new OutfitLibrary();
  const model=(avatar:Avatar)=>{
    if(!models.has(avatar)) {
      const guest=isAnimal(avatar) ? new AnimalActor(library,avatar,false) : new Actor(costume(avatar));
      scene.add(guest.root);
      models.set(avatar,guest);
    }
    return models.get(avatar)!;
  };
  const shadow=contact();
  const shadows=[shadow,shadow.clone(),shadow.clone()];
  scene.add(...shadows);
  const entry=host.closest(".inn-entry")!;
  const portrait=matchMedia("(max-width:720px),(max-aspect-ratio:11/10)");
  const reduce=matchMedia("(prefers-reduced-motion: reduce)").matches;
  let last=0,active:Avatar|undefined,origin=0,distance=0,drag=false,angle=0,jumpAt=-2000,hop=0;
  let w=0,h=0,top=-1;
  canvas.addEventListener("pointerdown",e=>{
    drag=true;
    distance=0;
    origin=e.clientX;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove",e=>{
    if(!drag)return;
    distance+=Math.abs(e.clientX-origin);
    angle+=(e.clientX-origin)*.016;
    origin=e.clientX;
  });
  canvas.addEventListener("pointerup",()=>{
    drag=false;
    if(distance<6 && active) {
      jumpAt=performance.now();
      hop=reduce?.18:.85;
    }
  });
  canvas.addEventListener("lostpointercapture",()=>{drag=false;});
  function frame(now:number) {
    if(host.isConnected && !gl!.isContextLost()) {
      try {
        draw(now);
        requestAnimationFrame(frame);
        return;
      } catch {
        // Keep the form responsive even if WebGL fails after the first frame.
      }
    }
    host.dataset.preview="flat";
    canvas.remove();
    for (const model of models.values()) model.dispose();
    library.dispose();
    key.shadow.dispose();
    disposeAssets(scene);
    gpu.dispose();
  }
  function draw(now:number) {
    if(document.hidden || now-last<(reduce?80:32))return;
    const dt=Math.min(.08,(now-last)/1000);
    last=now;
    const selected=entry.querySelector<HTMLElement>("[data-avatar][aria-pressed=true]")?.dataset.avatar as Avatar;
    if(!selected)return;
    const mobile=portrait.matches;
    const title=entry.querySelector<HTMLElement>(".inn-welcome")!.offsetTop;
    if(host.offsetWidth!==w || host.offsetHeight!==h || title!==top){
      w=host.offsetWidth;h=host.offsetHeight;top=title;
      if(!w||!h)return;
      gpu.setPixelRatio(renderRatio(display.profile,coarse,w,h,devicePixelRatio,gpu.capabilities.maxTextureSize));
      gpu.setSize(w,h,false);
      // Frame the feet and the crown in the available space above the form.
      const fovHeight=mobile?Math.max(3.48*h/Math.max(top,165),4.88*h/w):Math.max(4.52,7*h/w);
      cam.fov=T.MathUtils.radToDeg(2*Math.atan(.5*fovHeight/7));
      cam.position.set(0,4,7.13);
      cam.lookAt(0,2.70,.26);
      cam.setViewOffset(w,h,mobile?0:w*.19,mobile?(h-top)*.5:0,w,h);
    }
    if(selected!==active){
      for(const a of models.values())a.root.visible=false;
      active=selected;
      angle=selected==="phone" ? -.46 : .06;
      jumpAt=now;
      hop=reduce?0:.36;
    }
    const cast:Avatar[]=[selected,selected==="kid"?"phone":"kid",selected==="ice"?"bun":"ice"];
    cast.forEach((name,i)=>{
      const guy=model(name),side=i===0?0:i===1?-1:1;
      guy.root.visible=true;
      const u=T.MathUtils.clamp((now-jumpAt)/(350+hop*240),0,1);
      const jump=i===0?hop*4*u*(1-u):0;
      const x=side*1.47,z=i===0?.32:-.65;
      guy.root.position.set(x,1.146+.45*jump,z);
      guy.root.scale.setScalar(i===0?1:.83);
      shadows[i].position.set(x,1.144,z);
      shadows[i].scale.setScalar((i===0?1:.83)*(1-.24*jump));
      const t=reduce?800:now;
      guy.animate(t,dt,i,false,i===0?angle:-side*.51,0,jump,0);
    });
    gpu.render(scene,cam);
    if(!canvas.parentNode) {
      host.append(canvas);
      host.dataset.preview="live";
    }
  }
  frame(performance.now());
}
