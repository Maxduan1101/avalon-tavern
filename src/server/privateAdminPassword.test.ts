import {describe,expect,it} from "vitest";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {privateOps} from "./privateOps";
describe("explicit password exception only for the independent Unix/Tailscale admin entrance",()=>{
 it("preserves 16 otherwise, accepts 9 in opted-in intranet, rejects 8, and leaves the edge minimum at 24",()=>{
  const d=mkdtempSync(join(tmpdir(),"avalon-admin-length-"));
  const path=join(d,"table.sqlite"),publicOrigin="https://example.invalid",intranetOrigin="http://100.64.0.1:3001",peers=["100.64.0.2"],sock=join(d,"admin.sock"),edge="x".repeat(24);
  const admin9="x".repeat(9);
  try {
   expect(()=>privateOps(path,admin9,edge,publicOrigin,intranetOrigin,peers,sock)).toThrow();
   expect(()=>privateOps(path,admin9,edge,publicOrigin,intranetOrigin,peers,undefined,true)).toThrow();
   expect(()=>privateOps(path,admin9,edge,undefined,intranetOrigin,peers,sock,true)).toThrow();
   expect(()=>privateOps(path,"x".repeat(8),edge,publicOrigin,intranetOrigin,peers,sock,true)).toThrow();
   expect(()=>privateOps(path,admin9,"x".repeat(23),publicOrigin,intranetOrigin,peers,sock,true)).toThrow();
   expect(()=>privateOps(path,admin9,edge,publicOrigin,intranetOrigin,peers,sock,true).close()).not.toThrow();
  }finally{rmSync(d,{recursive:true,force:true})}
 });
});
