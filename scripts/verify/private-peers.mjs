// Runs multiple independent real Socket.IO tables against the production build, each with a disposable database.
import {spawn} from 'node:child_process';import {randomBytes} from 'node:crypto';import {mkdtemp,writeFile} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';import {io} from 'socket.io-client';
const delay=ms=>new Promise(r=>setTimeout(r,ms));const secret=()=>randomBytes(24).toString('base64url');
const until=async(f,t=25000)=>{const end=Date.now()+t;while(!f()){if(Date.now()>=end)throw Error('Wait for expected state timed out');await delay(40)}};
async function table(n){const d=await mkdtemp(path.join(os.tmpdir(),'private-check-')),port=25200+n,origin='http://127.0.0.1:'+port,adminPort=port+100,adminOrigin='http://127.0.0.1:'+adminPort,pw=secret(),adm=secret();await writeFile(path.join(d,'admin'),adm,{mode:0o600});let proc;const clients=[];
 async function start(){proc=spawn(process.execPath,['dist-server/server/index.js'],{stdio:'ignore',env:{...process.env,TAVERN_ROOMS: "0", PRIVATE_TABLE:'1',APP_MODE:'lan',GAME_ACCESS_CODE:pw,ROOM_STORE_PATH:path.join(d,'room.sqlite'),ADMIN_FILE:path.join(d,'admin'),ADMIN_ORIGIN:adminOrigin,ADMIN_PORT:String(adminPort),ADMIN_PEERS:'127.0.0.1',PORT:String(port),HOST:'127.0.0.1'}});for(let i=0;i<150;i++){try{if((await fetch(origin+'/healthz')).ok)return}catch{}await delay(40)}throw Error('startup failed')}
 async function stop(){if(!proc||proc.exitCode!==null)return;const closed=new Promise(r=>proc.once('exit',r));proc.kill('SIGTERM');await closed}
 const post=(u,v,cookie='')=>{const base=u.startsWith('/admin/')?adminOrigin:origin;return fetch(base+u,{method:'POST',headers:{Origin:base,'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(v)})};
 async function attach(c){
   c.sock?.disconnect();
   c.sock=io(origin,{transports:['websocket'],extraHeaders:{Cookie:c.cookie,Origin:origin},forceNew:true,reconnection:false});
   // The non-lean transport sends a pair. Never combine a new call from
   // room:state with the previous call's private list of awake players.
   let pending;
   c.sock.on('room:state',x=>pending=x);
   c.sock.on('player:privateState',x=>{ c.priv=x; c.pub=pending; });
   await until(()=>c.sock.connected);
 }
 async function cmd(c,e,v={},exact=null){const bare=['room:rejoin','room:sync'].includes(e),unsc=['room:create','room:join','room:leave','room:dissolve'].includes(e);
 const p=exact??{...(!unsc||e==='room:leave'?c.auth:{}),...v,...(bare?{}:{requestId:'r_'+randomBytes(16).toString('hex'),issuedAt:Date.now(),...(unsc?{}:{phaseId:c.pub.phaseId})})};return [await c.sock.timeout(5000).emitWithAck(e,p),p]}
 async function ok(c,e,v={},p=null){const [r,q]=await cmd(c,e,v,p);assert.equal(r.ok,true,e+': '+r.error);return [r,q]}
 let adminCookie='';
 try{await start();
 assert.equal((await post('/api/access',{code:'not-the-secret'})).status,401);
 assert.equal((await post('/admin/login',{password:pw})).status,403);
 adminCookie=(await post('/admin/login',{password:adm})).headers.get('set-cookie').split(';')[0];
 for(let i=0;i<n;i++){const r=await post('/api/access',{code:pw});const c={cookie:r.headers.get('set-cookie').split(';')[0]};clients.push(c);await attach(c);const [ack]=await ok(c,'room:create',{name:'匿名玩家'+i,targetPlayerCount:n});c.auth={roomCode:ack.roomCode,playerId:ack.playerId,sessionToken:ack.sessionToken};}
 const host=clients[0],one=id=>clients.find(c=>c.auth.playerId===id),stage=async p=>until(()=>clients.every(c=>c.pub?.phase===p));await until(()=>host.pub.players.length===n);
 const publicStatus=await fetch(origin+'/admin/status',{headers:{Cookie:host.cookie}});assert.equal(publicStatus.status,404);assert.match(publicStatus.headers.get('cache-control'),/no-store/);
 const status=async()=>await(await fetch(adminOrigin+'/admin/status',{headers:{Cookie:adminCookie}})).json();
 assert.equal((await fetch(adminOrigin+'/admin/status',{headers:{Cookie:host.cookie}})).status,401);assert.equal((await status()).seats,n);assert.equal(new Set(clients.map(c=>c.auth.roomCode)).size,1);
 for(const c of clients.slice(1))await ok(c,'player:setReady',{ready:true});await ok(host,'room:start');await stage('reveal');await until(()=>clients.every(c=>c.priv?.role));const initialRoles=clients.map(c=>c.priv.role);assert.ok(!JSON.stringify(await status()).includes(host.auth.sessionToken));assert.equal((await post('/admin/toggle',{open:false},adminCookie)).status,409);
 // A private table now opens with an interactive night. Play it like a real
 // client instead of waiting for every inactive-seat timeout to expire.
 const answer = (seats, action) => Promise.all(seats.map(c => ok(c, 'night:act', {action})));
 for (const step of ['peek', 'bow']) {
   await until(() => clients.every(c => c.pub.night?.step === step));
   await answer(clients, step);
 }
 await until(() => clients.every(c => c.pub.night?.step !== 'bow'));
 const calls = new Set();
 while (host.pub.night?.step !== 'dawn') {
   const step = host.pub.night?.step;
   assert.ok(step && !calls.has(step), 'Night must advance through distinct calls');
   calls.add(step);
   await until(() => clients.every(c => c.pub.night?.step === step && c.priv.night));
   const called = clients.filter(c => c.priv.night.called);
   assert.ok(called.length, 'At least one player must answer '+step);
   await answer(called, 'rise');
   await until(() => clients.every(c => c.pub.night?.looking) && called.every(c => c.priv.night.raised));
   for (const c of clients) if (!c.priv.night.called) assert.deepEqual(c.priv.night.lit, []);
   await answer(called, 'lower');
   await until(() => clients.every(c => c.pub.night?.step !== step));
 }
 assert.ok(calls.has('merlin') && calls.has('gun'));
 await stage('team');for(let q=0;q<3;q++){const s=host.pub,l=one(s.leaderId);const team=s.players.slice(0,s.tableRules.sizes[q]).map(x=>x.id);
 await ok(l,'team:propose',{questIndex:q,team});await stage('vote');const [a,request]=await ok(host,'vote:submit',{approved:true});assert.ok(a.ok);await ok(host,'vote:submit',{},request);
 if(q===0&&n===5){for(const c of clients)c.sock.disconnect();await stop();await start();await Promise.all(clients.map(async c=>{await attach(c);await ok(c,'room:rejoin');}));await until(()=>clients.every(c=>!c.pub.recovery));assert.equal(host.priv.canVote,false);assert.deepEqual(initialRoles,clients.map(c=>c.priv.role));adminCookie=(await post('/admin/login',{password:adm})).headers.get('set-cookie').split(';')[0]}
 for(const c of clients.slice(1))await ok(c,'vote:submit',{approved:true});await stage('mission');for(const c of clients){assert.equal(c.pub.revealedRoles.length,0);assert.ok(!Object.hasOwn(c.pub,'missionVotes'));assert.ok(!c.pub.players.some(x=>Object.hasOwn(x,'role')||Object.hasOwn(x,'sessionToken')))}
 if(q===1&&n===5){const sleeper=clients.find(c=>!team.includes(c.auth.playerId));sleeper.sock.disconnect();const old=host.pub.phaseId,oldRole=sleeper.priv.role;
     for(const id of team)await ok(one(id),'mission:submit',{failed:false});
     await until(()=>host.pub.phase==='team');await attach(sleeper);await ok(sleeper,'room:sync');
     await until(()=>sleeper.pub.phase==='team');assert.equal(sleeper.priv.role,oldRole);
     const wrong=await cmd(sleeper,'vote:submit',{}, {...sleeper.auth,approved:false,requestId:'r_'+randomBytes(16).toString('hex'),issuedAt:Date.now(),phaseId:old});assert.equal(wrong[0].ok,false);assert.equal(host.pub.voteSubmitted.length,0);continue}
 const off=clients.find(c=>!team.includes(c.auth.playerId));assert.equal((await cmd(off,'mission:submit',{failed:false}))[0].ok,false);
 for(const id of team){const c=one(id);await ok(c,'mission:submit',{failed:false});if(q===0&&n===5&&id===team[0]){for(const c of clients)c.sock.disconnect();await stop();await start();await Promise.all(clients.map(async c=>{await attach(c);await ok(c,'room:sync');}));await until(()=>clients.every(c=>!c.pub.recovery));assert.equal(c.priv.canMission,false);assert.ok(host.pub.missionSubmitted.includes(id));adminCookie=(await post('/admin/login',{password:adm})).headers.get('set-cookie').split(';')[0]}}
 await stage(q===2?'assassin':'team')}
 const killer=clients.find(c=>c.priv.role==='assassin'),merlin=clients.find(c=>c.priv.role==='merlin');await ok(killer,'assassin:choose',{targetId:merlin.auth.playerId});await stage('result');assert.equal(host.pub.winner,'evil');
 await ok(host,'room:restart');await stage('lobby');clients.at(-1).sock.disconnect();assert.equal((await post('/admin/toggle',{open:false},adminCookie)).status,200);await until(()=>clients.every(c=>!c.sock.connected));assert.equal((await fetch(origin+'/')).status,503);
 const closed=await fetch(origin+'/',{method:'HEAD'});assert.equal(closed.headers.get('x-avalon-closed'),'1');const refused=io(origin,{forceNew:true,reconnection:false,transports:['websocket'],extraHeaders:{Cookie:clients.at(-1).cookie,Origin:origin}});await new Promise((res,rej)=>{const t=setTimeout(()=>rej(Error('closed socket test timed out')),3500);refused.once('connect_error',()=>{clearTimeout(t);res()});refused.once('connect',()=>{clearTimeout(t);rej(Error('closed table accepted a socket'))})});refused.disconnect();
 assert.equal((await status()).open,false);await stop();await start();assert.equal((await fetch(origin+'/')).status,503);adminCookie=(await post('/admin/login',{password:adm})).headers.get('set-cookie').split(';')[0];
 assert.equal((await post('/admin/toggle',{open:true},adminCookie)).status,200);await Promise.all(clients.map(async c=>{await attach(c);await ok(c,'room:sync')}));assert.equal(host.pub.players.length,n);console.log(n+' real Socket.IO clients: full game, admin gate, close/reopen, SQLite recovery PASS');
 }finally{for(const c of clients)c.sock?.disconnect();await stop()}}
await Promise.all((process.argv.slice(2).length?process.argv.slice(2).map(Number):[5,6,7,8,9,10]).map(table));
