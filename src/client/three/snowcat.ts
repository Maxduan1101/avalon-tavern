import * as T from "three";
import { joint, loft, oval, part } from "./snowHeads";
import { gradient, paint, surface } from "./sculpt";
import { plushFace, seam, sides, smooth, type Face } from "./plushFace";

const cream=0xfffcf4, milk=0xfff6e8, silver=0xc4c4ce, ink=0x423443, pink=0xf49c9c;
const { PI, sin, cos, exp, abs }=Math;

// The shell bends forward at the rim, with a warm, recessed centre and a little ear down.
function ear(head:T.Group, s:number) {
  const e=joint(head,s*.429,.269,-.076,"wiggle");
  e.rotation.set(.124,-s*.31,-s*(s>0 ? .205 : .28),"YXZ");
  const shell=loft(e,cream,[[0,-.15,0,.207,.146],[0,.05,0,.231,.153],
    [.037*s,.208,0,.171,.123],[.108*s,.358,.002,.088,.079],
    [.156*s,.447,.011,.029,.032],[.164*s,.46,.014,.001]],24,true);
  gradient(shell,silver,cream,.025,.37);
  const liner=loft(e,pink,[[.017*s,.035,.126,.086,.026],[.019*s,.119,.121,.144,.042],
    [.068*s,.231,.10,.11,.034],[.136*s,.366,.07,.034,.017],[.156*s,.391,.061,.002]],18,true);
  gradient(liner,0xb36c80,0xffc4bc,.096,.36);
  seam(e,cream,.019,[[.156*s,.379,.071],[.167*s,.253,.113],[.16*s,.163,.139],
    [.107*s,.085,.168]],12);
  for (const i of [-1,0,1]) {
    const a=.044+i*.059;
    loft(e,milk,[[a*s,.038,.141,.057,.045],[a*s,.103,.158,.048,.028],
      [(a+.025)*s,.173,.177,.022,.014],[(a+.063)*s,.225-.035*i*i,.167,0]],9,true);
  }
}

// Cut a flattened lid across a round iris. Highlights and the sleeping crescent
// follow the cheek surface, so they remain flush at the side of the table.
function eye(face:Face,s:number){
  const open=joint(face.head,0,0,0), shut=joint(face.head,0,0,0);
  open.userData={eye:s,closed:false};
  shut.userData={eye:s,closed:true};
  shut.visible=false;
  const x=.269, y=-.082;
  const iris=surface(open,ink,36,16,(u,v)=>{
    const t=2*u-1, arc=Math.sqrt(Math.max(0,1-t*t));
    const px=s*(x+.144*t), py=y+.014*t+arc*(.196*v-.125);
    return [px,py,face.front(px,py)+.012];
  },s<0);
  const rim=new T.Color(ink), jade=new T.Color(0x8cccbc),deep=new T.Color(0x172437);
  const tint=new T.Color(), pupil=new T.Color(0x241f2c),sun=new T.Color(0xe2c084);
  paint(iris,(px,py)=>{
    const a=(abs(px)-x)/.144,b=(py-y-.014*a)/.125;
    const r=Math.hypot(a+.082,b*.84);
    tint.lerpColors(jade,deep,smooth(b,-.71,.39));
    tint.lerp(sun,.54*smooth(-b,.46,.92));
    tint.lerp(pupil,1-smooth(Math.hypot((a+.081)*1.32,(b-.185)*.965),.79,.86));
    return tint.lerp(rim,smooth(r,.796,.89));
  });
  face.patch(open,0xfffef9,s*x-.031,y+.013,.027,.025,.021,0,16,3);
  face.patch(open,0xfff1bc,s*x+.043,y-.055,.009,.009,.021,0,12,2);
  face.stroke(open,ink,[[.117,-.102,.001],[.145,-.057,.008],[.215,-.021,.014],
    [.31,-.011,.017],[.38,-.027,.013],[.428,-.069,.001]],.019,s);
  face.stroke(shut,0x61464a,[[.145,-.085,.001],[.184,-.11,.011],[.266,-.123,.015],
    [.341,-.106,.013],[.398,-.067,.001]],.015,s);
  face.stroke(face.head,0xb69f99,[[.186,.077,.001],[.213,.094,.01],[.249,.101,.013],
    [.289,.097,.002]],.009,s);
}

function muzzle(face:Face){
  const { head }=face;
  for(const s of sides){
    oval(head,cream,.079*s,-.235,.563,.126,.085,.07,.072*s);
    for (const [x,y] of [[.132,-.228],[.151,-.242],[.127,-.254]]) {
      oval(head,0xc3a39d,s*x,y,.629-.24*(x-.13),.008,.007,.006);
    }
    for (let i=-1;i<=1;i++){
      const y=-.236+.049*i;
      loft(head,0xeee6de,[[s*.197,y,.573,.004],[s*.447,y+.023*i,.534,.0055],
        [s*.655,y+.065*i-.009,.477,.004],[s*(.794-.019*i*i),y+.092*i-.041,.382,.0005]],6);
    }
  }
  const nose=loft(head,pink,[[0,-.229,.644,.006,.006],[0,-.209,.651,.036,.018],
    [0,-.178,.649,.063,.025],[0,-.168,.637,.046,.018],[0,-.165,.629,0]],18,true);
  gradient(nose,0xae5763,0xffb1ab,-.218,-.172);
  for(const s of sides) oval(head,0x94545d,s*.037,-.196,.664,.013,.007,.005,s*.4);
  oval(head,0xffe8d8,-.016,-.179,.674,.012,.005,.003);
  seam(head,0x6b4341,.008,[[0,-.216,.649],[0,-.24,.638],[0,-.261,.633]],6);
  const smile=face.mouth("smile");
  for(const s of sides) seam(smile,0x604041,.009,[[0,-.254,.633],[.025*s,-.274,.632],
    [.059*s,-.286,.634],[.096*s,-.283,.633],[.121*s,-.266,.637]],12);
  const laugh=face.mouth("laugh");
  oval(laugh,0x64313b,0,-.291,.624,.074,.063,.025);
  oval(laugh,pink,0,-.316,.641,.047,.026,.009);
}

export function snowcatHead() {
  const head=new T.Group();
  const shade=new T.Color(silver), creamWhite=new T.Color(cream);
  const f=plushFace(head,{w:.685,h:.544,d:.578,y:-.018,taper:.106,power:2.22,ruff:.036,
    base:milk,crown:0xedeef1,cheekX:.425,cheekY:-.222,cheek:0xff8f82,blush:.62,
    markings(c,x,y,z) {
      const front=smooth(z,.18,.45);
      c.lerp(creamWhite,front*.94*(1-smooth(y,-.144,.253)));
      // Very faint silver shading down the forehead and around each cheek.
      const brow=exp(-(((x-.03-y*.13)/.035)**2))*smooth(y,.108,.415)
        +exp(-(((x-.11-y*.19)/.044)**2))*smooth(y,.21,.437);
      const tabby=exp(-(((y+.178-.32*x)/.032)**2))+.72*exp(-(((y+.22-.24*x)/.036)**2));
      c.lerp(shade,.68*brow*front+.69*tabby*smooth(x,.46,.648)*smooth(z,-.06,.22));
    }});
  for(const s of sides){
    ear(head,s);
    eye(f,s);
  }
  muzzle(f);
  return head;
}

// A thin dark ribbon and a brass fish tag leave the coat and white bib visible.
function collar(coat:T.Group) {
  const ribbon=surface(coat,0x224458,56,12,(u,v)=>{
    const a=2*PI*u,b=2*PI*v,r=.406+.032*cos(b);
    return [r*sin(a),1.214-.051*cos(a)+.051*sin(b),.917*r*cos(a)];
  });
  gradient(ribbon,0x1a3041,0x477586,1.103,1.246);
  part(coat,0xedb752,new T.TorusGeometry(.039,.011,6,18),0,1.104,.419);
  const tag=joint(coat,.003,1.017,.45);
  tag.rotation.z=.19;
  oval(tag,0xd39137,0,0,0,.104,.066,.034);
  oval(tag,0xffce6e,0,.009,.013,.095,.054,.026);
  for(const s of sides)oval(tag,0xf7b752,-.104,s*.023,0,.022,.046,.02,s*.66);
  oval(tag,0x6a4338,.046,.018,.039,.012,.012,.007);
}

function pad(g:T.Group,y:number,z:number,depth:number){
  for(const s of sides) oval(g,pink,s*.031,y,z,.044,.047,depth,-s*.42);
  oval(g,0xf6acaa,0,y-.028,z,.048,.041,depth);
  for(const i of [-1,0,1]){
    oval(g,milk,.081*i,y-.091+.018*i*i,z-.079,.071,.08,.089);
    oval(g,pink,.081*i,y-.093+.017*i*i,z+.008,.029,.036,.015,-.23*i);
  }
}

export function snowcatBody(){
  const coat=new T.Group(),sleeve=new T.Group(),hand=new T.Group(),thigh=new T.Group(),boot=new T.Group();
  const fur=loft(coat,cream,[[0,.474,0,.07,.06],[0,.549,0,.283,.255],
    [0,.742,0,.453,.415],[0,.973,0,.464,.423],[0,1.232,0,.391,.353],
    [0,1.397,0,.306,.277],[0,1.453,0,.075,.075]],36,true);
  const back=new T.Color(0xe1e2ea),bib=new T.Color(milk),tint=new T.Color();
  paint(fur,(_,y,z)=>tint.lerpColors(back,bib,smooth(z,-.31,.36)).multiplyScalar(.77+.23*smooth(y,.49,.856)));
  collar(coat);
  oval(sleeve,0xedeaea,0,-.148,0,.163,.271,.18);
  oval(hand,cream,0,-.092,0,.146,.219,.168);
  oval(hand,milk,0,-.229,.032,.162,.144,.159);
  pad(hand,-.222,.183,.018);
  oval(thigh,0xe8e7e9,0,-.149,.023,.194,.245,.179);
  oval(boot,cream,0,-.18,0,.17,.277,.166);
  oval(boot,milk,0,-.348,.073,.186,.134,.224);
  for(const i of [-1,0,1]) oval(boot,milk,i*.094,-.391,.218-.023*i*i,.083,.09,.108);
  const sole=joint(boot,0,-.467,.076);
  sole.rotation.set(PI*.5,0,PI);
  pad(sole,-.026,0,.017);
  const curledTail=new T.Group();
  const tip=loft(curledTail,cream,[[0,.69,-.227,.078],[-.328,.64,-.176,.128],
    [-.53,.634,.061,.142],[-.531,.684,.293,.144],[-.396,.77,.464,.132],
    [-.155,.821,.53,.118],[.083,.85,.517,.109],[.212,.902,.454,.084],[.239,.936,.412,.01]],18);
  gradient(tip,0xc6c4ce,cream,.617,.916);
  return {coat,sleeve,hand,thigh,boot,curledTail};
}

export function snowcatTail(){
  const tail=new T.Group();
  const plume=loft(tail,cream,[[0,0,0,.078],[.134,-.106,-.22,.126],[.379,-.16,-.327,.14],
    [.621,-.093,-.365,.134],[.779,.109,-.351,.135],[.786,.34,-.323,.127],
    [.692,.469,-.312,.121],[.583,.474,-.292,.089],[.537,.446,-.277,.024],[.534,.442,-.276,0]],18);
  const white=new T.Color(cream),gray=new T.Color(0xbcbfcd),tint=new T.Color();
  paint(plume,(_,y,_z,i)=>{
    const u=Math.floor(i/18)/27;
    return tint.lerpColors(white,gray,(.08+.38*(.5+.5*cos(46*u)))*smooth(u,.22,.41)*(1-smooth(u,.62,.84)))
      .multiplyScalar(.83+.17*smooth(y,-.2,.18));
  });
  return tail;
}
