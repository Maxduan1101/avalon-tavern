import express,{type Express} from "express";
import type {IncomingMessage,ServerResponse} from "node:http";
import { createHash, timingSafeEqual, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type {Server} from "socket.io";
import path from "node:path";
import type {RoomManager} from "./roomManager";
const hash=(s:string)=>createHash("sha256").update(s).digest();
const eq=(a:string,b:string)=>timingSafeEqual(hash(a),hash(b));
const day=()=>Math.floor((Date.now()+28800000)/86400000);
const adminPage=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>阿瓦隆 · 管理</title><style>:root{color-scheme:dark}body{background:#142921;color:#f2f1e7;font:16px/1.6 system-ui;margin:0}main{max-width:620px;margin:auto;padding:26px 16px}h1{color:#ead4a9}section{background:#203b30;border:1px solid #46604f;border-radius:12px;padding:16px;margin:10px 0}input,button{padding:10px;background:#193125;color:#fff;border:1px solid #9ca786;border-radius:7px;font:inherit}button{cursor:pointer;margin:4px}li{margin:4px}#err{color:#ffcb8f}a{color:#e4ca96}</style><main><a href="/">← 圆桌</a><h1>圆桌管理</h1><p id="err" role="status"></p><form id="login"><label>管理员口令 <input id="pw" type="password" autocomplete="current-password" required></label> <button>登录</button></form><div id="panel" hidden><section><h2 id="state"></h2><p id="stats"></p><button id="switch"></button><button id="refresh">刷新</button><button id="logout">退出后台</button><p>关桌保留座位和存档，只有管理页继续开放。对局进行中不能误关；先由房主确认结束或重开，回到大厅后再关。</p></section><section><h2>最近运行记录</h2><ol id="logs"></ol></section></div></main><script src="/admin/app.js" defer></script></html>`;
const adminJS=`const el=id=>document.getElementById(id);let opened=false;async function call(url,data){const r=await fetch('/admin/'+url,{method:data?'POST':'GET',headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined,cache:'no-store'});const j=await r.json();if(!r.ok)throw Object.assign(Error(j.error||'请求失败'),{status:r.status});return j}async function refresh(){try{const d=await call('status');opened=d.open;el('login').hidden=true;el('panel').hidden=false;el('state').textContent=opened?'牌桌开放中':'牌桌已关闭';el('stats').textContent='座位 '+d.seats+' · 在线 '+d.online+' · '+d.phase+' · 今日服务流量约 '+(d.bytes/1e6).toFixed(2)+' MB';el('switch').textContent=opened?'关闭游戏入口':'重新开放游戏';el('switch').disabled=opened&&d.active;el('logs').replaceChildren(...d.logs.map(x=>{const l=document.createElement('li');l.textContent=new Date(x.time).toLocaleString()+'\u3000'+x.event;return l}));}catch(e){if(e.status===401){el('panel').hidden=true;el('login').hidden=false}else el('err').textContent=e.message}}el('login').onsubmit=async e=>{e.preventDefault();try{await call('login',{password:el('pw').value});el('pw').value='';el('err').textContent='';await refresh()}catch(e){el('err').textContent=e.message}};el('switch').onclick=async()=>{if(!confirm(opened?'确认关闭牌桌并断开玩家连接？':'确认重新开放牌桌？'))return;try{await call('toggle',{open:!opened});await refresh()}catch(e){el('err').textContent=e.message}};el('logout').onclick=async()=>{await call('logout',{});await refresh()};el('refresh').onclick=refresh;refresh();setInterval(()=>{if(!document.hidden&&!el('panel').hidden)refresh()},8000);`;
const phases: Record<string,string>={lobby:"等候入席",reveal:"身份揭晓",team:"队长组队",vote:"队伍表决",proposalResult:"组队结果",mission:"执行任务",missionResult:"任务结果",speech:"发言",assassin:"刺杀阶段",result:"已结算"};
export function privateOps(file:string,admin:string,edge:string,publicOrigin:string|undefined,adminOrigin:string|undefined=undefined,adminPeers:readonly string[]=[],adminSocket?:string,allowShortIntranetAdmin=false){
 const shortIntranet=allowShortIntranetAdmin&&!!(publicOrigin&&adminOrigin&&adminSocket&&adminPeers.length);
 if((allowShortIntranetAdmin&&!shortIntranet)||admin.length<(shortIntranet?9:16)||(publicOrigin&&edge.length<24))throw Error("独立管理凭据或回源保护未配置");
 const db=new DatabaseSync(path.join(path.dirname(file),"table-ops.sqlite"));
 db.exec("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS pref(k INTEGER PRIMARY KEY, v INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY,time INTEGER,event TEXT); CREATE TABLE IF NOT EXISTS usage(d INTEGER,k TEXT,v INTEGER,PRIMARY KEY(d,k));INSERT OR IGNORE INTO pref VALUES(1,1)");
 const put=db.prepare("INSERT INTO events(time,event) VALUES(?,?)"),prune=db.prepare("DELETE FROM events WHERE id<=(SELECT coalesce(max(id),0)-180 FROM events)");
 const log=(event:string)=>{put.run(Date.now(),event);prune.run()};log("服务启动");
 let open=Boolean(db.prepare("SELECT v FROM pref WHERE k=1").get()?.v),snapshot="";
 const sessions=new Map<string,{expiry:number;peer:string}>(),attempts=new Map<string,{n:number,t:number}>();
 const get=db.prepare("SELECT v FROM usage WHERE d=? AND k=?"),add=db.prepare("INSERT INTO usage VALUES(?,?,?) ON CONFLICT(d,k) DO UPDATE SET v=v+excluded.v");
 const totalCap=1_000_000_000,ipCap=350_000_000;
 const usage=(k:string)=>Number(get.get(day(),k)?.v||0),cap=(k:string)=>usage("*")<totalCap&&usage(k)<ipCap;
 const charge=(k:string,n:number)=>{if(!n)return;const d=day();db.exec("BEGIN");try{add.run(d,"*",n);add.run(d,k,n);db.exec("COMMIT")}catch(e){db.exec("ROLLBACK");throw e}};
 const key=(r:IncomingMessage)=>hash(String(r.headers["cf-connecting-ip"]||r.socket.remoteAddress||"local")).toString("hex");
 const trust=(r:IncomingMessage)=>!publicOrigin||(r.headers.host===new URL(publicOrigin).host&&eq(String(r.headers["x-avalon-edge"]||""),edge));
 const guard=(req:IncomingMessage,res:ServerResponse,next:()=>void)=>{
  let url:string;try{url=decodeURIComponent(new URL(req.url??"/","http://internal").pathname).toLowerCase();}catch{res.writeHead(400,{"Cache-Control":"no-store"});res.end();return;}if(url==="/healthz"&&["127.0.0.1","::1","::ffff:127.0.0.1"].includes(req.socket.remoteAddress??""))return next();
  const fail=(n:number,message:string)=>{res.writeHead(n,{"Cache-Control":"no-store","Content-Type":"text/plain; charset=utf-8"});res.end(message)};
  if(!trust(req))return fail(403,"不接受此入口。");
  if(/(^|\/)admin(?:;[^/]*|\/|$)/.test(url))return fail(404,"资源不存在。");
  if(!open){res.setHeader("X-Avalon-Closed","1");return fail(503,"圆桌已关闭。请等桌主重新开放后，再刷新本页回到原座位。");}
  const k=key(req);if(!cap(k))return fail(429,"本桌今日访问额度已用完。");
  res.once("finish",()=>charge(k,2*(1000+Math.min(Number(req.headers["content-length"])||0,16384)+(Number(res.getHeader("Content-Length"))||0))));next();
 };
 const install=(app:Express,io:Server,rooms:()=>RoomManager)=>{
  const stats=()=>{
    const manager=rooms();
    let seats=0, online=0, active=false, phase=phases.lobby;
    const codes=manager.roomCodes();
    for(const code of codes){
      const room=manager.getRoom(code);
      if(!room)continue;
      seats+=room.players.length;
      online+=room.players.filter(player=>player.connected&&!player.isAI).length;
      active ||= room.phase!=="lobby" && room.phase!=="result";
      phase=phases[room.phase];
    }
    return {seats,online,active,phase:codes.length>1 ? codes.length+" 桌 · "+(active?"对局中":"等候入席") : phase};
  };
  const observe=()=>{const s=stats();const key=s.seats+"/"+s.online+"/"+s.phase;if(key!==snapshot){snapshot=key;log(s.phase+" · 已入座 "+s.seats+" · 在线 "+s.online)}};
  const timer=setInterval(()=>{observe();const now=Date.now();for(const [k,t] of sessions)if(t.expiry<now)sessions.delete(k);for(const [k,r] of attempts)if(r.t<now)attempts.delete(k);db.prepare("DELETE FROM usage WHERE d<?").run(day()-2)},10000);timer.unref();
  io.engine.on("connection",sock=>{const k=key(sock.request);
   // The HTTP socket used for the first polling handshake can be later reused for artwork. Count game packets on the active transport instead.
   let pending=0;const addPacket=(packet:{data?:unknown})=>{if(sock.transport.name!=="websocket")return;const v=packet.data;pending+=2*(60+(typeof v==="string"?Buffer.byteLength(v):Buffer.isBuffer(v)?v.length:16))};
   const flush=()=>{if(pending){charge(k,pending);pending=0}};const t=setInterval(()=>{flush();if(!cap(k))sock.close(true)},5000);t.unref();
   sock.on("packet",addPacket);sock.on("packetCreate",addPacket);sock.once("close",()=>{clearInterval(t);flush()})});
  if(!adminOrigin||!adminPeers.length)throw Error("管理监听必须限定 Tailscale 地址与已允许设备");
  const adminHost=new URL(adminOrigin).host;
  const peer=(r:IncomingMessage)=>adminSocket
    ? (!r.socket.remoteAddress&&typeof r.headers["x-avalon-admin-peer"]==="string"?r.headers["x-avalon-admin-peer"]:"")
    : (r.socket.remoteAddress??"").replace(/^::ffff:/,"");
  const adminKey=(r:IncomingMessage)=>hash(peer(r)).toString("hex");
  app.use((req,res,next)=>{
   res.set({"Cache-Control":"private, no-store","X-Frame-Options":"DENY","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Permissions-Policy":"microphone=(),camera=(),geolocation=()","Content-Security-Policy":"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"});
   if(req.headers.host!==adminHost||!adminPeers.includes(peer(req))){res.status(403).end();return}next()
  });
  app.get("/",(_req,res)=>res.redirect(302,"/admin"));
  app.use("/admin",(_req,res,next)=>{res.set({"Cache-Control":"private, no-store","X-Frame-Options":"DENY","Referrer-Policy":"no-referrer"});next()});
  app.get(["/admin","/admin/"],(_req,res)=>res.type("html").send(adminPage.replace('<a href="/">','<a href="'+(publicOrigin||"#")+'">')));
  app.get("/admin/app.js",(_req,res)=>res.type("application/javascript").send(adminJS));
  app.use("/admin",express.json({limit:"2kb"}));
  app.use("/admin",(req,res,next)=>{if(req.method==="POST" && (req.get("origin")!==adminOrigin||!req.is("application/json"))){res.status(403).json({error:"请求来源不符"});return}next()});
  const ck="avalon-tailscale-ops";
  app.post("/admin/login",(req,res)=>{const k=adminKey(req),now=Date.now();const a=attempts.get(k);if(a&&a.n>=5&&a.t>now){res.status(429).json({error:"尝试过多，请十分钟后再来"});return}
   if(typeof req.body?.password!=="string"||!eq(req.body.password,admin)){const n=(a&&a.t>now?a.n:0)+1;attempts.set(k,{n,t:now+600000});if(n===1||n===5)log("管理登录失败");res.status(403).json({error:"管理员口令不正确"});return}
   attempts.delete(k);const token=randomBytes(32).toString("base64url");sessions.set(hash(token).toString("hex"),{expiry:now+8*3600000,peer:peer(req)});
   res.cookie(ck,token,{httpOnly:true,sameSite:"strict",secure:false,path:"/admin",maxAge:8*3600000});log("管理员登录");res.json({ok:true})});
  const adminID=(cookies:string)=>hash(cookies.split(";").map(s=>s.trim()).find(s=>s.startsWith(ck+"="))?.slice(ck.length+1)??"").toString("hex");
  app.use("/admin",(req,res,next)=>{const entry=sessions.get(adminID(req.headers.cookie||""));if(!entry||entry.expiry<Date.now()||entry.peer!==peer(req)){res.status(401).json({error:"请登录管理后台"});return}next()});
  app.get("/admin/status",(_req,res)=>{observe();res.json({open,...stats(),bytes:usage("*"),logs:db.prepare("SELECT time,event FROM events ORDER BY id DESC LIMIT 80").all()})});
  app.post("/admin/logout",(req,res)=>{sessions.delete(adminID(req.headers.cookie||""));res.clearCookie(ck,{path:"/admin",secure:false});res.json({ok:true})});
  app.post("/admin/toggle",(req,res)=>{const v=req.body?.open;if(typeof v!=="boolean"){res.status(400).json({error:"状态无效"});return}if(!v&&stats().active){res.status(409).json({error:"对局进行中，请先由房主结束本局"});return}
    if(v!==open){db.prepare("UPDATE pref SET v=? WHERE k=1").run(Number(v));open=v;log(v?"开启游戏入口":"关闭游戏入口");if(!v){io.emit("table:closed");io.disconnectSockets(true)}}res.json({ok:true})});
  app.use((_req,res)=>res.status(404).json({error:"没有此管理接口"}));
 };
 return {guard,install,close:()=>db.close()};
}
