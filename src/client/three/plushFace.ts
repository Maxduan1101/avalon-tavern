import * as T from "three";
import { joint, loft, oval, part } from "./snowHeads";
import { paint, surface } from "./sculpt";

type Point = [number, number, number];
type Stroke = [x:number, y:number, halfWidth:number][];
export const sides = [-1, 1] as const;
const { PI, abs, cos, sin, pow, exp } = Math;
const signed = (x:number, n:number) => Math.sign(x)*pow(abs(x),n);
const ink = 0x312439;
export const smooth = T.MathUtils.smoothstep;

export function seam(g:T.Group, color:number, radius:number, pts:Point[], steps=14) {
  const path=new T.CatmullRomCurve3(pts.map(p=>new T.Vector3(...p)));
  return part(g,color,new T.TubeGeometry(path,steps,radius,6));
}

// A soft, slightly bottom-heavy superellipsoid. The embroidery uses the inverse
// surface too, so a blink stays on the cheek even when viewed almost edge-on.
export function plushFace(head:T.Group, {
  w=.668, h=.526, d=.546, y=-.025, z=.024, power=2.26, taper=.075,
  cheekX=.404, cheekY=-.172, cheek=0xff8c8c, blush=.53, base, crown=base,
  markings,ruff=0,
}:{
  w?:number; h?:number; d?:number; y?:number; z?:number; power?:number; taper?:number;
  cheekX?:number; cheekY?:number; cheek?:number; blush?:number; base:number; crown?:number;
  ruff?:number; markings?:(c:T.Color,x:number,y:number,z:number)=>void;
}) {
  const width=(v:number)=>w*(1-taper*v);
  const front=(a:number,b:number)=>{
    const t=(b-y)/h;
    return z+d*pow(Math.max(0,1-pow(abs(a)/width(t),power)-pow(abs(t),power)),1/power);
  };
  const shell=surface(head,base,80,44,(u,v)=>{
    const a=2*PI*(u-.5), b=PI*(v-.5), e=2/power, t=signed(sin(b),e);
    const side=signed(sin(a)*cos(b),e);
    // Taper a few soft tufts out of the silhouette, leaving the painted face undisturbed.
    const fluff=ruff*smooth(abs(side),.78,.965)*exp(-(((t+.218)/.437)**2))
      *(.68+.32*cos(23*t-3*cos(a)));
    return [(width(t)+fluff)*side,y+h*t+fluff*t*.71,z+d*signed(cos(a)*cos(b),e)];
  });
  const low=new T.Color(base), high=new T.Color(crown), rose=new T.Color(cheek), c=new T.Color();
  paint(shell,(px,py,pz)=>{
    const x=abs(px);
    c.lerpColors(low,high,smooth(py,y-h*.87,y+h*.64));
    markings?.(c,x,py,pz);
    const r2=((x-cheekX)/.119)**2+((py-cheekY)/.075)**2;
    c.lerp(rose,blush*exp(-r2)*smooth(pz,.12,.29));
    return c.multiplyScalar(.81+.19*smooth(py,y-h,y-h*.47));
  });
  function patch(g:T.Group,col:number,x:number,y:number,rx:number,ry:number,depth:number,angle=0,n=24,m=5) {
    return surface(g,col,n,m,(u,v)=>{
      const a=2*PI*u, dx=v*rx*sin(a), dy=v*ry*cos(a);
      const xx=x+dx*cos(angle)-dy*sin(angle), yy=y+dy*cos(angle)+dx*sin(angle);
      return [xx,yy,front(xx,yy)+depth];
    });
  }
  function stroke(g:T.Group,col:number,path:Stroke,depth=.01,s=1) {
    const curve=new T.CatmullRomCurve3(path.map(p=>new T.Vector3(...p)),false,"catmullrom",.4);
    return surface(g,col,path.length*4,2,(u,v)=>{
      const p=curve.getPoint(u), dir=curve.getTangent(u);
      const r=p.z*(2*v-1)/Math.max(.001,Math.hypot(dir.x,dir.y));
      const a=s*(p.x-dir.y*r), b=p.y+dir.x*r;
      return [a,b,front(a,b)+depth];
    },s<0);
  }
  // A subtle lower iris glow, a dark upper lid and a pair of offset catchlights.
  // Only the visible lid is drawn, so the closed form can follow a different arc.
  function eyes({
    x=.255, y=-.085, rx=.089, ry=.107, iris=0x855142, rim=ink, lining=0, liner=0,
    droop=0, brows=0, lash=false, blushLines=0, under=0,
  }={}) {
    for (const s of sides) {
      const open=joint(head,0,0,0), shut=joint(head,0,0,0);
      open.userData={eye:s,closed:false};
      shut.userData={eye:s,closed:true};
      shut.visible=false;
      const cx=s*x;
      const line=(g:T.Group,col:number,pts:Stroke,d=.019)=>
        stroke(g,col,pts.map(([a,b,r])=>[x+a*rx,y+b*ry,r]),d,s);
      if(lining) patch(open,lining,cx+s*rx*.044,y,rx*1.18,ry*1.12,.007,s*droop,36,7);
      const lens=patch(open,rim,cx,y,rx,ry,.012,s*droop,32,10);
      const edge=new T.Color(rim), shine=new T.Color(iris), dark=new T.Color(0x1b1828), mix=new T.Color();
      paint(lens,(a,b,_z,i)=>{
        const u=(a-cx)/rx,v=(b-y)/ry,r=Math.floor(i/33)/10;
        mix.lerpColors(shine,dark,smooth(v+.2*u*u,-.78,.49));
        return mix.lerp(edge,smooth(r,.72,1));
      });
      patch(open,0x1c1725,cx,y+.12*ry,rx*.62,ry*.66,.016,0,24);
      if (rx>.1) patch(open,0xffd493,cx-.09*rx,y-.638*ry,.245*rx,.063*ry,.017,.061,14,2);
      patch(open,0xfffdf6,cx-.30*rx,y+.40*ry,.244*rx,.211*ry,.021,0,16,3);
      patch(open,0xffecda,cx+.39*rx,y-.32*ry,.094*rx,.092*ry,.021,0,12,2);
      if(liner) {
        line(open,liner,[[-1,.16,.001],[-.7,.74,.009],[-.13,1,.013],[.56,.90,.016],[.93,.49,.012],[1.1,.08,.001]]);
        if(lash) line(open,liner,[[.68,.74,.008],[.99,.81,.011],[1.25,1.02,.0005]]);
      }
      const shutColor=under||liner||rim;
      line(shut,shutColor,[[-.97,-.093,.002],[-.58,.24,.012],[.04,.36,.015],[.62,.21,.012],[1,-.09,.002]]);
      if(lash) line(shut,shutColor,[[.54,.23,.008],[.9,.25,.01],[1.16,.43,.0001]]);
      if(brows) line(head,brows,[[-.62,1.46,.001],[-.14,1.68,.009],[.42,1.71,.009],[.8,1.59,.001]],.008);
      if(blushLines) for(const a of [-.032,0,.032]) {
        patch(head,blushLines,s*(cheekX+a),cheekY-.002,.005,.016,.007,-.44,8,2);
      }
    }
  }
  const mouth=(type:"smile"|"laugh")=>{
    const g=joint(head,0,0,0);
    g.userData.mouth=type;
    g.visible=type==="smile";
    return g;
  };
  function smile(y:number,w=.088,col=ink,cat=false) {
    const g=mouth("smile");
    for(const s of sides) stroke(g,col,cat
      ? [[0,y+.015,.008],[w*.36,y-.013,.009],[w*.71,y-.015,.008],[w,y+.008,.001]]
      : [[-.004,y-.014,.008],[w*.46,y-.009,.008],[w*.81,y+.003,.006],[w,y+.019,.001]],.012,s);
    return g;
  }
  function laugh(y:number,r=.074,col=ink) {
    const g=mouth("laugh");
    // A broad upper lip curving down at the centre and a rounded, tapered chin.
    const cup=(color:number,scale:number,depth:number)=>surface(g,color,24,6,(u,v)=>{
      const a=2*u-1, arc=Math.max(0,1-a*a), x=r*scale*a;
      const b=y+r*scale*(.356-.077*arc-(1-v)*1.04*arc**.76);
      return [x,b,front(x,b)+depth];
    });
    cup(col,1,.009);
    cup(0x9e4451,.83,.013);
    patch(g,0xff9290,0,y-r*.381,r*.53,r*.205,.016);
    return g;
  }
  function nose(y:number,r:number,col:number) {
    const z=front(0,y)+.008;
    loft(head,col,[[0,y-r*.62,z,.008,.006],[0,y-.04*r,z,r*.83,.41*r],
      [0,y+.39*r,z,r,.43*r],[0,y+.57*r,z,r*.6,.26*r],[0,y+.6*r,z,.005,.003]],14,true);
    oval(head,0xffd8c4,-.29*r,y+.36*r,z+.412*r,.22*r,.096*r,.052*r,-.06);
  }
  return {head,front,patch,stroke,eyes,mouth,smile,laugh,nose};
}
export type Face = ReturnType<typeof plushFace>;
