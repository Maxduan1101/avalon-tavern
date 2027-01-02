import * as T from "three";
import { batch } from "./batch";
import { seam, sides } from "./plushFace";
import { gradient } from "./sculpt";
import { joint, loft, oval, part } from "./snowHeads";

const ink=0x16182d, lapis=0x3d486c, velvet=0x792643, silk=0xffefd2, gold=0xf7c270, brass=0xa66031;
const { PI, sin, cos }=Math;

// The keeper's mask is hollow behind the brass filigree. Only the lights
// within the eye sockets are self-lit, even when the tavern goes dark.
function cowl(){
  const g=new T.Group();
  gradient(loft(g,ink,[[0,-.58,-.04,.42,.36],[0,-.32,-.07,.572,.49],[0,.12,-.06,.618,.544],
    [0,.458,-.095,.514,.429],[0,.686,-.193,.288,.266],[.052,.731,-.416,.149,.164],
    [.122,.588,-.66,.074,.071],[.14,.417,-.714,.015]],30,true),ink,lapis,-.47,.655);
  oval(g,brass,.14,.393,-.719,.052,.069,.052);
  oval(g,0x090a18,0,-.036,.161,.509,.522,.411);
  for(const s of sides) {
    seam(g,0x24213a,.071,[[.357*s,-.488,.314],[.533*s,-.184,.278],[.511*s,.213,.294],
      [.313*s,.433,.348],[0,.537,.357]]);
    seam(g,gold,.013,[[.34*s,-.453,.365],[.49*s,-.19,.372],[.469*s,.18,.395],
      [.272*s,.394,.43],[0,.49,.419]]);
    loft(g,brass,[[.088*s,-.113,.53,.05,.052],[.201*s,.013,.471,.238,.09],
      [.334*s,.114,.44,.211,.083],[.489*s,.255,.412,.102,.044],[.596*s,.4,.382,.005,.005]],16,true);
    seam(g,gold,.032,[[.018*s,.016,.571],[.192*s,.131,.547],[.366*s,.144,.492],[.585*s,.375,.391]]);
    for(let i=0;i<3;i++){
      const x=(.38-.079*i)*s,y=.014-i*.038;
      loft(g,i%2?brass:gold,[[x*.74,y-.19,.462+.036*i,.002],[x,y,.48+.028*i,.068,.046],
        [x*1.16,y+.079,.452+.027*i,.019]],9,true);
    }
    oval(g,0x070513,.223*s,.014,.551,.148,.103,.04,s*.21);
    seam(g,0xffdda0,.011,[[.068*s,.002,.571],[.204*s,.106,.571],[.364*s,.092,.532]]);
    for(let i=0;i<3;i++)oval(g,brass,(.47-.029*i)*s,.149+.049*i,.494,.018,.018,.018);
  }
  // A long hooked nose and a moonstone set in a lozenge.
  gradient(loft(g,gold,[[0,-.282,.698,.009,.008],[0,-.15,.637,.062,.082],[0,-.007,.567,.097,.101],
    [0,.173,.523,.079,.065],[0,.292,.49,.009,.012]],12,true),0x93572e,0xffdb8f,-.22,.193);
  for(const [c,z,r] of [[gold,.525,.117],[0x31737f,.552,.083],[0x8ef1d4,.59,.038]])
    part(g,c,new T.OctahedronGeometry(),0,.313,z).scale.set(.67*r,r,.34*r);
  batch(g);
  const eyes=joint(g,0,0,0);
  const lamp=new T.MeshBasicMaterial({color:0xffce64});
  for(const s of sides){
    const light=new T.Mesh(new T.SphereGeometry(1,14,10),lamp);
    light.position.set(.217*s,.007,.592);light.scale.set(.051,.071,.019);
    eyes.add(light);
  }
  return {head:g,eyes};
}

function uniform(){
  const g=new T.Group();
  gradient(loft(g,velvet,[[0,-.14,0,.389,.323],[0,.183,0,.324,.29],[0,.54,0,.38,.31],
    [0,.814,0,.421,.289],[0,1.044,0,.236,.23]],26,true),0x3d1528,0xb94253,-.15,.97);
  // Apron, leather belt and small tools tucked into one side.
  loft(g,0x294255,[[0,-.459,.291,.39,.053],[0,-.086,.252,.369,.105],[0,.153,.24,.32,.104]],18,true);
  for(const y of [-.425,-.38])seam(g,0xe4ba79,.009,[[-.357,y,.312],[0,y,.351],[.357,y,.312]]);
  loft(g,0x502a29,[[0,.046,0,.36,.37],[0,.171,0,.35,.359]],24,true);
  part(g,gold,new T.BoxGeometry(.199,.135,.04),0,.107,.368);
  part(g,ink,new T.BoxGeometry(.155,.092,.041),0,.107,.373);
  loft(g,silk,[[0,.413,.307,.011,.019],[0,.798,.24,.218,.08],[0,1.039,.137,.198,.101]],16,true);
  for(const s of sides){
    loft(g,ink,[[0,.372,.324,.006],[.146*s,.673,.292,.069,.045],[.288*s,.862,.174,.112,.09],[.177*s,1.002,.091,.046,.071]],13,true);
    seam(g,gold,.01,[[0,.399,.341],[.12*s,.66,.352],[.24*s,.848,.297]]);
    oval(g,0xad2440,s*.114,.832,.337,.13,.087,.065,.155*s);
    oval(g,0x661030,s*.124,.839,.398,.072,.018,.018,.13*s);
    const pocket=joint(g,s*.285,.322,.222);
    pocket.rotation.set(0,s*.48,s*.17);
    part(pocket,ink,new T.BoxGeometry(.175,.039,.046));
  }
  oval(g,gold,0,.829,.394,.056,.058,.038);
  for(const y of [.24,.361,.483]) oval(g,gold,0,y,.325,.029,.028,.022);
  seam(g,gold,.01,[[0,.357,.344],[.081,.256,.328],[.178,.239,.309],[.283,.331,.25]]);
  // Cape and standing collar.
  gradient(loft(g,ink,[[0,-.538,-.337,.486,.052],[0,-.213,-.359,.427,.072],
    [0,.64,-.272,.406,.136],[0,.906,-.107,.491,.22],[0,1.197,-.098,.468,.277]],22,true),
    0x20192e,lapis,-.4,1.13);
  batch(g);
  const {head,eyes}=cowl();
  head.position.set(0,1.534,.009);
  g.add(head);
  return {chest:g,head,eyes};
}

// Each segment points along local -Y. Two links meet at a bent elbow or knee.
function segment(sleeve:boolean, cuff:boolean) {
  const g=new T.Group();
  const r=sleeve?.136:.156;
  const c=sleeve?lapis:ink;
  gradient(loft(g,c,[[0,-1,0,r*.644],[0,-.68,0,r*.925],[0,-.26,0,r],[0,.04,0,r*.925],[0,.193,0,r*.31]],14,true),
    ink,sleeve?0x566185:0x373349,-.996,0);
  if(cuff){
    for(const [color,y,h] of [[silk,-.867,.225],[brass,-.732,.038],[gold,-.98,.024]])
      part(g,color,new T.CylinderGeometry(r*.91,r*.92,h,16),0,y,0);
  }
  return batch(g);
}

function glove(s:number){
  const g=new T.Group();
  oval(g,silk,0,0,0,.109,.07,.104);
  for(let i=0;i<4;i++){
    const x=.044*(i-1.5);
    oval(g,silk,x,0,.071,.026,.04,.119-.011*Math.abs(i-1));
  }
  oval(g,0xffdbaf,-s*.093,.003,.037,.044,.055,.063);
  return batch(g);
}
function shoe(){
  const g=new T.Group();
  oval(g,0x171225,0,-.093,.047,.134,.039,.242);
  oval(g,0x512c31,0,-.036,.063,.13,.082,.218);
  oval(g,0x362332,0,.042,-.04,.131,.15,.145);
  part(g,brass,new T.BoxGeometry(.132,.044,.036),0,.023,.147);
  return batch(g);
}

function halfDeck(){
  const g=new T.Group();
  for(let i=0;i<4;i++){
    const leaf=joint(g,0,i*.016,0);
    leaf.rotation.y=(i-3)*.016;
    part(leaf,i%2?gold:silk,new T.BoxGeometry(.54,.016,.79));
  }
  part(g,0x83203b,new T.BoxGeometry(.509,.014,.756),0,.051,0);
  part(g,gold,new T.RingGeometry(.141,.151,24),0,.059,0).rotation.x=-PI/2;
  for(let i=0;i<8;i++){
    const a=i*PI/4;
    const needle=part(g,gold,new T.OctahedronGeometry(),.079*sin(a),.059,.079*cos(a));
    needle.rotation.y=a;needle.scale.set(.028,.003,i%2?.05:.112);
  }
  return batch(g);
}

export function makeSteward() {
  const root=new T.Group();
  root.name="Keeper of the night";
  const {chest,head,eyes}=uniform();
  const deck=halfDeck(),split=deck.clone();
  const limbs=sides.map(s=>{
    const arm=segment(true,false),fore=segment(true,true),hand=glove(s);
    const thigh=segment(false,false),shin=segment(false,false),foot=shoe();
    root.add(arm,fore,hand,thigh,shin,foot);
    return {s,arm,fore,hand,thigh,shin,foot};
  });
  // A soft footprint grounds the keeper when real-time shadows are off.
  const circle=new T.CircleGeometry(.752,28);
  const colors=new Float32Array(circle.attributes.position.count*4);
  colors[3]=.82;
  circle.setAttribute("color",new T.BufferAttribute(colors,4));
  const shade=new T.Mesh(circle,new T.MeshBasicMaterial({transparent:true,vertexColors:true,depthWrite:false}));
  shade.rotation.x=-PI/2;
  shade.position.y=.024;
  root.add(chest,deck,split,shade);
  return {root,chest,head,eyes,limbs,deck,split};
}
