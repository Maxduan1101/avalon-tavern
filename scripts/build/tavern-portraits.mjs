// Render each rig once for the small public portraits and once for the wardrobe.
// Opening the wardrobe should never require another WebGL context.
import { chromium } from "@playwright/test";
import { createServer } from "vite";
import { writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";

const dev = await createServer({ configFile: false, server: { host: "127.0.0.1", port: 0, hmr: false } });
let browser;
try {
  await dev.listen();
  browser = await chromium.launch(existsSync(chromium.executablePath()) ? {} : {channel:"chrome"});
  const page = await browser.newPage();
  await page.route("**/render.html", route => route.fulfill({contentType:"text/html",body:"<!DOCTYPE html>"}));
  await page.goto(dev.resolvedUrls.local[0]+"render.html");
  const atlases = await page.evaluate(async () => {
    // The 3×3 wardrobe atlases only contain built-in rigs. Optional outfits ship their own portraits.
    const { HOUSE_AVATARS }=await import("/src/shared/tavern.ts");
    const { Actor,costume }=await import("/src/client/three/actor.ts");
    const T=await import("/node_modules/three/build/three.module.js");
    const gpu=new T.WebGLRenderer({alpha:true,antialias:true,preserveDrawingBuffer:true});
    const columns = 3, rows = Math.ceil(HOUSE_AVATARS.length/columns);
    gpu.setClearColor(0,0);
    const scene=new T.Scene();
    // A broad key, soft shadows and a cool rim keep the embroidery visible
    // on both dark fur and light fabric. All these lights are offline only.
    gpu.shadowMap.enabled=true;
    gpu.shadowMap.type=T.PCFShadowMap;
    const key=new T.DirectionalLight(0xffeedf,1.78);
    key.position.set(-3,5,4);
    key.target.position.y=1.5;
    key.castShadow=true;
    Object.assign(key.shadow.camera,{left:-2,right:2,top:2,bottom:-2,near:1,far:12});
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.mapSize.set(1024,1024);
    key.shadow.normalBias=.006;
    key.shadow.radius=9;
    const rim=new T.DirectionalLight(0xc3e0ff,2.78);
    rim.position.set(2,4,-4);
    const fill=new T.DirectionalLight(0xfff4eb,.5);
    fill.position.set(3,.1,4);
    scene.add(key,key.target,rim,fill,new T.HemisphereLight(0xfffbf9,0xf4ccc0,1.67));
    // Close-up half-width and centre height, full-length half-height, turn.
    const framing={
      moss:[1.148,1.875,1.635,.04],kid:[1.26,2.055,1.7,.18],phone:[1.035,2.035,1.59,-.42],
      bun:[.794,2.191,1.597,-.219],ice:[1.24,2.135,1.6,-.15],
      penguin:[1.125,2.006,1.63,.19],snowcat:[1.137,2.028,1.6,-.17],
      rose:[.827,2.131,1.48,-.24],blush:[1.09,1.942,1.564,-.114],
    };
    // Only the offline full-length plate has floating petals and glints.
    function spring() {
      const accents=new T.Group();
      const mark=(path,color,x,y,z,scale,angle=0)=>{
        const mesh=new T.Mesh(new T.ShapeGeometry(path),new T.MeshBasicMaterial({color}));
        mesh.position.set(x,y,z);
        mesh.rotation.z=angle;
        mesh.scale.setScalar(scale);
        accents.add(mesh);
      };
      const petal=new T.Shape();
      petal.moveTo(0,-.96);
      petal.bezierCurveTo(-.85,.12,-.68,1.28,-.03,.74);
      petal.bezierCurveTo(.48,1.28,.86,.16,0,-.96);
      for (const [x,y,r] of [[-.77,1.765,.89],[.916,2.39,-.78],[.89,.683,-.98]]) {
        mark(petal,0xe48a83,x,y,0,.077,r);
        mark(petal,0xffc7ba,x,y,.004,.061,r);
      }
      const star=new T.Shape();
      star.moveTo(0,1);
      for (let i=1;i<=8;i++){
        const a=Math.PI*i/4,r=i%2?.33:1;
        star.lineTo(.9*r*Math.sin(a),r*Math.cos(a));
      }
      for (const [x,y] of [[-.615,2.08],[.766,2.159]]) {
        mark(star,0xee9f45,x,y,0,.072);
        mark(star,0xffefa4,x,y,.005,.044);
      }
      return accents;
    }
    // Fine warm ink at depth breaks, baked once into the illustrated portrait.
    // No outline pass, texture or shader is needed in the game.
    function illustrate(camera,width,height) {
      const accents=spring();
      scene.add(accents);
      const target=new T.WebGLRenderTarget(2*width,2*height,{
        depthTexture:new T.DepthTexture(2*width,2*height),type:T.HalfFloatType
      });
      gpu.setRenderTarget(target);
      gpu.render(scene,camera);
      gpu.setRenderTarget(null);
      const finish=new T.ShaderMaterial({
        uniforms:{
          colorMap:{value:target.texture}, depths:{value:target.depthTexture},
          stepSize:{value:new T.Vector2(1/410,1/512)}
        },
        vertexShader:`varying vec2 p;
          void main(){p=uv;gl_Position=vec4(position.xy,0.,1.);}`,
        fragmentShader:`uniform sampler2D colorMap;
          uniform sampler2D depths;
          uniform vec2 stepSize;
          varying vec2 p;
          void main(){
            float d=texture2D(depths,p).r;
            float edge=0.;
            for (int i=0;i<8;i++) {
              float a=float(i)*.78539816;
              vec2 shift=vec2(cos(a),sin(a))*stepSize;
              float nearZ=texture2D(depths,p+shift).r;
              edge=max(edge,smoothstep(.0014,.008,nearZ-d));
            }
            vec4 base=texture2D(colorMap,p);
            vec3 ink=base.rgb*vec3(.321,.152,.11);
            gl_FragColor=vec4(mix(base.rgb,ink,edge*.83),base.a);
            #include <colorspace_fragment>
          }`,
      });
      const page=new T.Mesh(new T.PlaneGeometry(2,2),finish);
      page.frustumCulled=false;
      gpu.render(page,camera);
      scene.remove(accents);
      for (const mesh of accents.children) { mesh.material.dispose(); mesh.geometry.dispose(); }
      target.dispose();
      page.geometry.dispose();
      finish.dispose();
    }
    const cast = HOUSE_AVATARS.map(avatar => new Actor(costume(avatar)));
    function render(width, height, full) {
      // Supersample each cell separately to avoid sampling the neighbouring hat
      // or requiring a large WebGL framebuffer on the build host.
      gpu.setSize(2*width,2*height);
      const atlas=gpu.domElement.ownerDocument.createElement("canvas");
      atlas.width=width*columns;
      atlas.height=height*rows;
      const context=atlas.getContext("2d");
      context.imageSmoothingQuality="high";
      cast.forEach((actor,i)=>{
        const [extent,centre,body,turn]=framing[HOUSE_AVATARS[i]];
        const walk = HOUSE_AVATARS[i] === "bun";
        const y=full ? body-(walk ? .144 : .096) : centre;
        const h=full ? body : extent, w=h*width/height;
        const cam=new T.OrthographicCamera(-w,w,h,-h,.1,16);
        cam.position.set(0,y+(walk ? .72 : full ? .55 : .42),7);
        cam.lookAt(0,y,0);
        scene.add(actor.root);
        // Catch the greeting between steps, with space for the cat on the left.
        if (walk && full) actor.root.position.x=.139;
        actor.animate(walk ? 1320 : 0,1,0,false,full ? turn : 0,0,0,0);
        if (walk && full) {
          actor.root.getObjectByName("bun").rotation.z+=.081;
          illustrate(cam,width,height);
        } else gpu.render(scene,cam);
        context.drawImage(gpu.domElement,i%columns*width,Math.floor(i/columns)*height,width,height);
        scene.remove(actor.root);
      });
      return atlas.toDataURL("image/webp",full ? .91 : .89);
    }
    return { heads9:render(192,192,false), looks9:render(576,720,true) };
  });
  for (const [file,atlas] of Object.entries(atlases)) {
    if(!atlas.startsWith("data:image/webp;base64,")) throw Error("WebP export unavailable");
    await writeFile(`public/assets/tavern/${file}.webp`,Buffer.from(atlas.split(",")[1],"base64"));
  }
} finally {
  await browser?.close();
  await dev.close();
}
