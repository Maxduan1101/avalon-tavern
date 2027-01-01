import {describe,it,expect} from "vitest";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {DatabaseSync} from "node:sqlite";
import {createHash} from "node:crypto";
import {EventEmitter} from "node:events";
import type {IncomingMessage,ServerResponse} from "node:http";
import {privateOps} from "./privateOps";
describe("专属游戏回源预算，绝不压测公网",()=>{
 it("同 IP 到限不影响另一位玩家，全国桌额度到限仍能访问后台；昨天账本不影响今天",()=>{
 const d=mkdtempSync(join(tmpdir(),"avalon-quota-")),ops=privateOps(join(d,"room.sqlite"),"exclusive-admin-testing", "",undefined);
 const db=new DatabaseSync(join(d,"table-ops.sqlite")),day=Math.floor((Date.now()+28800000)/86400000);
 const set=(day:number,k:string,v:number)=>db.prepare("INSERT OR REPLACE INTO usage VALUES (?,?,?)").run(day,k,v);
 const h=(v:string)=>createHash("sha256").update(v).digest("hex");
 function probe(ip:string,url="/"){const q={url,headers:{},socket:{remoteAddress:ip}},e=new EventEmitter();let status=200;const res=Object.assign(e,{writeHead(n:number){status=n},end(){},getHeader(){return 100},setHeader(){}});ops.guard(q as unknown as IncomingMessage,res as unknown as ServerResponse,()=>{});return status}
 try{set(day,h("192.0.2.20"),350_000_000);expect(probe("192.0.2.20")).toBe(429);expect(probe("192.0.2.21")).toBe(200);set(day,"*",1_000_000_000);expect(probe("192.0.2.21")).toBe(429);expect(probe("192.0.2.21","/admin")).toBe(404);set(day,"*",0);set(day-1,h("192.0.2.21"),900_000_000);expect(probe("192.0.2.21")).toBe(200)}finally{db.close();ops.close();rmSync(d,{recursive:true,force:true})}});
});
