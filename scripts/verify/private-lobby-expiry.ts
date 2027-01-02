/** Disposable SQLite fixtures with backdated offline timestamps: exercise the production socket, admin, and persistence boundaries without making a production table wait. */
import { mkdtemp,writeFile,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn,type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { io,type Socket } from "socket.io-client";
import { RoomManager } from "../../src/server/roomManager";
import { RoomStore } from "../../src/server/infrastructure/roomStore";
import { snapshotRoom } from "../../src/server/infrastructure/roomSnapshot";
import { profile } from "../../src/shared/tableProfile";
import type { PublicRoomState } from "../../src/shared/game";

const d=await mkdtemp(path.join(tmpdir(),"avalon-private-expiry-")),file=path.join(d,"rooms.sqlite");
const port=25410,adminPort=25411,origin="http://127.0.0.1:"+port,adminOrigin="http://127.0.0.1:"+adminPort;
const secret=()=>randomBytes(24).toString("base64url"),pw=secret(),admin=secret();
await writeFile(path.join(d,"admin"),admin,{mode:0o600});
const wait=(ms:number)=>new Promise(r=>setTimeout(r,ms));
async function until(f:()=>boolean|Promise<boolean>,ms=20000){const end=Date.now()+ms;while(!await f()){if(Date.now()>=end)throw Error("expected state not received");await wait(50)}}
let proc:ChildProcess|undefined;const sockets:Socket[]=[];
const post=(u:string,url:string,value:object,cookie="")=>fetch(u+url,{method:"POST",headers:{Origin:u,"Content-Type":"application/json",Cookie:cookie},body:JSON.stringify(value)});
const getCookie=(r:Response)=>r.headers.get("set-cookie")!.split(";")[0];
async function start(){proc=spawn(process.execPath,["dist-server/server/index.js"],{stdio:"ignore",env:{...process.env,TAVERN_ROOMS: "0", PRIVATE_TABLE:"1",APP_MODE:"lan",GAME_ACCESS_CODE:pw,ROOM_STORE_PATH:file,ADMIN_FILE:path.join(d,"admin"),ADMIN_ORIGIN:adminOrigin,ADMIN_PORT:String(adminPort),ADMIN_PEERS:"127.0.0.1",PORT:String(port),HOST:"127.0.0.1"}});await until(async()=>{try{return (await fetch(origin+"/healthz")).ok}catch{return false}})}
async function stop(){for(const s of sockets)s.disconnect();if(proc&&proc.exitCode===null){const end=new Promise(r=>proc!.once("exit",r));proc.kill("SIGTERM");await end}proc=undefined}
async function loginAdmin(){const r=await post(adminOrigin,"/admin/login",{password:admin});assert.equal(r.status,200);return getCookie(r)}
async function attach(){const r=await post(origin,"/api/access",{code:pw});assert.equal(r.status,200);const s=io(origin,{transports:["websocket"],reconnection:false,forceNew:true,extraHeaders:{Cookie:getCookie(r),Origin:origin}});sockets.push(s);const state:{pub?:PublicRoomState}={};s.on("room:state",x=>state.pub=x);await until(()=>s.connected);return {s,state}}
const seat=(m:RoomManager,name:string)=>m.createRoom(name);
const generated=new RoomManager([],undefined,{}, {privateTable:true});const host=seat(generated,"Seat A"),other=seat(generated,"Seat B"),online=seat(generated,"Seat C");const r=generated.getRoom(host.roomCode)!;
generated.setTargetPlayerCount(host.roomCode,host.playerId,host.sessionToken,7);
const customized={...profile(7),kind:"custom" as const,seconds:23};generated.configureTable(host.roomCode,host.playerId,host.sessionToken,customized);
generated.disconnectPlayer(host.playerId);generated.disconnectPlayer(other.playerId);
const p1=r.players.find(x=>x.id===host.playerId)!,p2=r.players.find(x=>x.id===other.playerId)!;
const now=Date.now();p1.lobbyOfflineSince=now-300000+5500;p2.lobbyOfflineSince=now-300000+9000;
let fixture=new RoomStore(file);fixture.save(snapshotRoom(r,null));fixture.checkpoint();fixture.close();generated.close();
try{
 await start();const c=await attach();assert.equal((await c.s.timeout(5000).emitWithAck("room:rejoin",online)).ok,true);
 await until(()=>c.state.pub?.players.length===3);await until(()=>c.state.pub?.players.length===2,14000);
 assert.equal(c.state.pub?.hostId,online.playerId);
 const stale=await attach();assert.equal((await stale.s.timeout(5000).emitWithAck("room:rejoin",host)).ok,false);stale.s.disconnect();
 await until(()=>c.state.pub?.players.length===1,14000);
 let key=await loginAdmin();assert.equal((await post(adminOrigin,"/admin/toggle",{open:false},key)).status,200);
 await until(()=>!c.s.connected);
 const status=async()=>await(await fetch(adminOrigin+"/admin/status",{headers:{Cookie:key}})).json();
 assert.equal((await status()).seats,1);assert.equal((await fetch(origin+"/")).status,503);
 await stop();
 // The synthetic timestamp represents >5 minutes elapsed during a closed-table maintenance interval.
 fixture=new RoomStore(file);const saved=fixture.load().rooms[0];
 assert.equal(saved.players.length,1);assert.equal(saved.players[0].connected,false);
 saved.players[0].lobbyOfflineSince=Date.now()-301000;
 saved.idleSince=saved.players[0].lobbyOfflineSince;
 saved.recovery={deadline:Date.now()+3000,remainingMs:0,timer:null,expectedPlayerIds:[]};fixture.save(saved);fixture.checkpoint();fixture.close();
 await start();key=await loginAdmin();assert.equal((await status()).open,false);assert.equal((await status()).seats,1);
 await until(async()=>(await status()).seats===0);assert.equal((await fetch(origin+"/")).status,503);
 assert.equal((await post(adminOrigin,"/admin/toggle",{open:true},key)).status,200);
 const fresh=await attach();assert.equal((await fresh.s.timeout(5000).emitWithAck("room:rejoin",online)).ok,false);
 const joined=await fresh.s.timeout(5000).emitWithAck("room:create",{name:"Seat C",requestId:"r_"+randomBytes(16).toString("hex"),issuedAt:Date.now()});
 assert.equal(joined.ok,true);assert.notEqual(joined.playerId,online.playerId);await until(()=>fresh.state.pub?.players.length===1);
 assert.equal(fresh.state.pub?.hostId,joined.playerId);assert.equal(fresh.state.pub?.targetPlayerCount,7);assert.deepEqual(fresh.state.pub?.tableRules,customized);
 console.log("Socket.IO expired host transfer, old session, closed-table SQLite recovery, vacant rule persistence and first player host: PASS");
}finally{await stop();await rm(d,{recursive:true,force:true})}
