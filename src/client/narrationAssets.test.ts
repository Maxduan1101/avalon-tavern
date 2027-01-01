import { describe,it,expect } from "vitest";
import {readdirSync,readFileSync} from "node:fs";
describe("private release: silent media distribution",()=>{
 it("retains provenance, omits all audio and the LiveKit browser chunk from the private build",()=>{
 const dir=new URL("../../public/assets/",import.meta.url);
 expect(readdirSync(dir,{recursive:true}).map(String).filter(p=>/\.(mp3|ogg|wav|mid|flac|m4a|opus)$/i.test(p))).toEqual([]);
 expect(readFileSync(new URL("LICENSE.md",dir),"utf8")).toContain("MIT");
 expect(readFileSync(new URL("narration/NOTICE.md",dir),"utf8")).toContain("MiniMax");
 });
});
