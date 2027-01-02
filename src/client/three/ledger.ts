import * as T from "three";
import { batch } from "./batch";
import { POURS } from "../../shared/drinks";

const pages = [
  ["雪夜", "初雪", [2,2,4], "十二月初七，湖上封冰。牛奶要留到最后，沿着杯壁慢慢下。"],
  ["码头", "边车", [8,9,12], "骑摩托来的客人习惯把头盔搁在吧台上。他只喝酸的。"],
  ["花房", "五月女王", [1,10,15], "花店打烊时送来一把花。留一片玫瑰，夹在下一页。"],
  ["余烬", "黑森林", [4,11,13], "老猎人说咖啡苦了点。加一颗黑樱桃，明晚再问他。"],
  ["渡口", "风穿绿篱", [12,14,16], "薄荷轻拍两下就够了。碾得太碎，舌尖会发涩。"],
  ["灯下", "黄昏", [0,0,1], "雨刚停，西窗落下来一道红光。就照那个颜色调。"],
] as const;

export function ledgerShelf(parent:T.Group,z:number) {
  const books=new T.Group();
  books.position.set(0,2.295,z);
  const texts=["霜","潮","花","焰","风","暮"];
  for(let i=0;i<6;i++){
    const h=[.65,.74,.68,.78,.73,.66][i], x=(i-2.5)*.235;
    const cover=document.createElement("canvas");cover.width=96;cover.height=320;
    const c=cover.getContext("2d")!;
    const dye=["#315063","#854535","#476456","#774334","#35475a","#8a592d"][i];
    c.fillStyle=dye;c.fillRect(0,0,96,320);
    const shade=c.createLinearGradient(0,0,96,0);
    ["#170d0ae6","#ffffff13","#0000","#160706b0"].forEach((v,k)=>shade.addColorStop(k/3,v));
    c.fillStyle=shade;c.fillRect(0,0,96,320);
    c.strokeStyle="#dbb978"; c.fillStyle="#ffdf98"; c.lineWidth=3;
    for (const y of [21,29,83,211,275,286]) c.fillRect(9,y,78,3);
    c.strokeRect(15,98,66,99); c.textAlign="center";
    c.font="bold 51px serif";c.fillText(texts[i],48,167);
    c.font="23px Georgia"; c.fillText("✧",48,61); c.fillText("0"+(i+1),48,252);
    const map=new T.CanvasTexture(cover);map.colorSpace=T.SRGBColorSpace;
    const book=new T.Mesh(new T.BoxGeometry(.221,h,.42),new T.MeshStandardMaterial({color:dye,roughness:.6}));
    book.position.set(x,h/2,0); books.add(book);
    const coverFace=new T.Mesh(new T.PlaneGeometry(.222,h),new T.MeshBasicMaterial({map,color:0xdacec4,toneMapped:false}));
    coverFace.position.set(x,h/2,.214);books.add(coverFace);
  }
  parent.add(batch(books,"preserve"));
  return books;
}

export function openLedger(page:number,flip:()=>void) {
  const el=document.createElement("dialog");
  el.className="cellar-ledger";el.setAttribute("aria-label","酒保手记");
  const show=()=>{
    const [chapter,name,mix,text]=pages[page];
    const counts=new Map<number,number>();
    for (const item of mix) counts.set(item,(counts.get(item)??0)+1);
    el.innerHTML='<button data-close aria-label="合上">×</button><div><small>酒 保 手 记　·　'+chapter+
      '</small><h2>'+name+'</h2><em>✧</em>'+
      [...counts].map(([i,n])=>'<p><i style="--ink:#'+POURS[i].color.toString(16).padStart(6,"0")+'"></i>'+POURS[i].name+'<b></b>'+(n===1?"一":"二")+' 份</p>').join("")+
      '<blockquote>'+text+'</blockquote><footer><button data-prev aria-label="上一页">‹</button><span>—　'+(page+1)+'　—</span><button data-next aria-label="下一页">›</button></footer></div>';
    el.querySelector("[data-close]")!.addEventListener("click",()=>el.close());
    el.querySelector("[data-prev]")!.addEventListener("click",()=>turn(-1));
    el.querySelector("[data-next]")!.addEventListener("click",()=>turn(1));
  };
  function turn(d:number) { page=(page+d+pages.length)%pages.length;flip();show(); }
  el.onclose=()=>el.remove();
  el.onclick=e=>{ if(e.target===el)el.close(); };
  el.onkeydown=e=>{if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();turn(e.key==="ArrowLeft"?-1:1)}};
  document.body.append(el);show();el.showModal();flip();
  return el;
}
