// Optional art refresh after changing costumes. The login and lightweight fallback
// use one transparent atlas rendered from the very same models as the WebGL stage.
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
  const atlas = await page.evaluate(async () => {
    const { AVATARS }=await import("/src/shared/tavern.ts");
    const { Actor,costume }=await import("/src/client/three/actor.ts");
    const T=await import("/node_modules/three/build/three.module.js");
    const gpu=new T.WebGLRenderer({alpha:true,antialias:true,preserveDrawingBuffer:true});
    const size = 144;
    gpu.setSize(8*size,2*size);
    gpu.autoClear=false;
    gpu.setClearColor(0,0);
    gpu.clear();
    const scene=new T.Scene();
    const key=new T.DirectionalLight(0xffe2bc,2.2);
    key.position.set(-3,5,4);
    const rim=new T.DirectionalLight(0xb5f4ff,2.35);
    rim.position.set(2,4,-4);
    scene.add(key,rim,new T.HemisphereLight(0xfff5ed,0xffc6c4,1.84));
    AVATARS.forEach((avatar,i)=>{
      const actor=new Actor(costume(avatar));
      const extent=({cat:1.12,goat:1.12,pig:.968,moss:1.19,kid:1.12,ice:1.24,twin:1.16,bun:1.08})[avatar] ?? 1.014;
      const cam=new T.OrthographicCamera(-extent,extent,extent,-extent,.1,16);
      cam.position.set(0,2.8,7);
      cam.lookAt(0,avatar==="twin"?2.015:avatar==="ice"?2.135:avatar==="cat"?2.12:avatar==="kid"?2.06:1.94,0);
      scene.add(actor.root);
      actor.animate(250,.1,0,false,0,0,0,0);
      gpu.setViewport(i%8*size,(1-Math.floor(i/8))*size,size,size);
      gpu.render(scene,cam);
      scene.remove(actor.root);
    });
    return gpu.domElement.toDataURL("image/webp",.86);
  });
  if(!atlas.startsWith("data:image/webp;base64,"))throw Error("WebP export unavailable");
  await writeFile("public/assets/tavern/heads16.webp",Buffer.from(atlas.split(",")[1],"base64"));
} finally {
  await browser?.close();
  await dev.close();
}
