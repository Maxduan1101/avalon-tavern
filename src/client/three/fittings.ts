import * as T from "three";
import { FRONT_DOOR, LANTERNS, MAIN_SWITCH } from "../../shared/fixtures";
import { batch } from "./batch";

/** Hinged oak doors, the brass wall toggle and the unlit storm lamps. */
export function fittings(halo: T.Texture) {
  const root = new T.Group(), rigid = new T.Group();
  const cube = new T.BoxGeometry(), pin = new T.CylinderGeometry(1, 1, 1, 12);
  const ball = new T.SphereGeometry(1, 14, 10);
  const timber = new T.MeshStandardMaterial({color:0x38282a});
  const oak = new T.MeshStandardMaterial({color:0x755043});
  const brass = new T.MeshStandardMaterial({color:0xc09354, metalness:.55, roughness:.34});
  const iron = new T.MeshStandardMaterial({color:0x372e2a, metalness:.32});
  const ceramic = new T.MeshStandardMaterial({color:0xeadbb3, roughness:.29});
  function part(parent:T.Group, mat:T.Material, x:number,y:number,z:number,
                w:number,h:number,d:number, geo:T.BufferGeometry=cube) {
    const m = new T.Mesh(geo,mat);
    m.position.set(x,y,z); m.scale.set(w,h,d); parent.add(m);
    return m;
  }

  const door = FRONT_DOOR, half = door.width / 2, h = door.height;
  const frame = new T.Group();
  frame.position.set(door.x,0,door.z); frame.rotation.y = door.rotation;
  part(frame,oak,0,h+.12,0,door.width+.6,.29,.51);
  part(frame,brass,0,h+.26,0,door.width+.7,.026,.55);
  part(frame,iron,0,.025,0,door.width,.05,.55);
  part(frame,brass,0,.05,.14,door.width,.018,.05);
  const leaves = [-1,1].map(side=>{
    part(frame,timber,side*(half+.1),h/2,0,.22,h,.47);
    part(frame,oak,side*(half+.12),h/2,.22,.112,h,.092);
    part(frame,brass,side*(half+.03),h/2,.24,.018,h,.016);
    const leaf = new T.Group();
    const x = -side*half/2;
    part(leaf,timber,x,h/2,0,half,h,.147);
    for (let i=0;i<6;i++) part(leaf,oak,x+(i-2.5)*.17,h/2,.07,.16,h-.28,.039);
    for (const y of [.23,1.16,3.42]) part(leaf,timber,x,y,.105,half,.18,.078);
    for (const y of [.42,3.23]) {
      part(leaf,iron,x*.77,y,.14,.92,.112,.045);
      part(leaf,brass,0,y,.142,.049,.34,.049,pin);
      for(let j=1;j<=4;j++) part(leaf,brass,-j*side*.2,y,.164,.027,.027,.02,ball);
    }
    part(leaf,iron,x*1.6,1.54,.108,.18,.51,.056);
    part(leaf,brass,x*1.6,1.59,.179,.08,.08,.08,ball);
    part(leaf,brass,x*1.6,1.46,.22,1,1,1,new T.TorusGeometry(.119,.023,7,28));
    leaf.position.set(side*half,0,0);
    frame.add(batch(leaf,false));
    return {side,leaf};
  });
  root.add(frame);
  // A moonlit wedge only falls across the threshold as the doors part.
  const spill = new T.MeshBasicMaterial({map:halo,color:0x9ecfff,transparent:true,
    depthWrite:false,blending:T.AdditiveBlending,opacity:0});
  const plane = new T.PlaneGeometry();
  part(frame,spill,0,.014,1.08,3.75,6.4,1,plane).rotation.x = -Math.PI/2;

  // Tiny pilot jewel is still visible when the room is dark.
  const sw = MAIN_SWITCH;
  const plate = new T.Group();
  plate.position.set(sw.x,sw.sill+sw.height-.37,sw.z); plate.rotation.y=sw.rotation;
  part(plate,timber,0,0,0,sw.width+.09,.83,.12);
  part(plate,brass,0,0,.077,sw.width,.74,.06);
  part(plate,iron,0,0,.111,.34,.49,.026);
  for (const sign of [-1,1]) {
    part(plate,brass,0,sign*.31,.113,.026,.026,.014,ball);
    part(plate,ceramic,sign*.132,0,.143,.058,.117,.083,ball);
  }
  part(plate,brass,0,1.82,.01,.017,2.98,.017,pin);
  for(const y of [.56,1.39,2.24,3.1]) part(plate,brass,0,y,.015,.102,.035,.064);
  const jewel = new T.MeshBasicMaterial({color:0xffb669});
  part(plate,jewel,0,.195,.14,.052,.052,.046,ball);
  const lever = new T.Group();
  lever.position.z=.147;
  part(lever,brass,0,0,.103,.033,.033,.18);
  part(lever,ceramic,0,0,.231,.091,.077,.135,ball);
  batch(plate,false).add(batch(lever,false));
  // Tall enough to find from the table, with a pull within paw's reach.
  const chain = new T.Group();
  const chainLength = sw.height-.51;
  part(chain,brass,0,-chainLength/2,0,.011,chainLength,.011,pin);
  for (let n=0; n<21; n++) part(chain,brass,0,-n*chainLength/21,0,.022,.022,.022,ball);
  part(chain,brass,0,-chainLength,0,.055,.064,.055,pin);
  part(chain,ceramic,0,-chainLength-.119,0,.096,.142,.096,ball);
  batch(chain,false);
  plate.add(chain);
  const pilot = new T.Sprite(new T.SpriteMaterial({map:halo,depthWrite:false,blending:T.AdditiveBlending}));
  pilot.position.set(0,.19,.2); pilot.scale.set(.87,.87,1);
  plate.add(pilot);
  root.add(plate);

  // Share a single batch for the eight cages. The light on each tabletop
  // is a radial wash, avoiding eight additional lights in every shader.
  const lens = new T.CylinderGeometry(.091,.104,.33,16);
  const lamps = LANTERNS.map(({id,x,sill:y,z})=>{
    for(const [dy,r,thick,mat] of [[.035,.163,.07,iron],[.086,.136,.042,brass],
      [.463,.145,.039,brass],[.521,.092,.079,iron],[.582,.053,.05,brass]] as const) {
      part(rigid,mat,x,y+dy,z,r,thick,r,pin);
    }
    for(let i=0;i<4;i++){
      const a=i*Math.PI/2;
      part(rigid,brass,x+.119*Math.sin(a),y+.273,z+.119*Math.cos(a),.012,.373,.012,pin);
    }
    part(rigid,brass,x,y+.62,z,1,1,1,new T.TorusGeometry(.059,.008,5,14));
    const glass = new T.MeshStandardMaterial({color:0x554138,emissive:0xffbb63,emissiveIntensity:0,roughness:.21});
    part(root,glass,x,y+.275,z,1,1,1,lens);
    const light = new T.Group();
    const pool = new T.MeshBasicMaterial({map:halo,transparent:true,depthWrite:false,blending:T.AdditiveBlending});
    part(light,pool,x,y+.011,z,2.49,2.49,1,plane).rotation.x = -Math.PI/2;
    const glow = new T.Sprite(new T.SpriteMaterial({map:halo,blending:T.AdditiveBlending,depthWrite:false}));
    glow.position.set(x,y+.314,z); glow.scale.set(1.66,1.66,1);
    light.add(glow); root.add(light);
    return {id,light,glass,pool,glow,power:0};
  });
  root.add(batch(rigid,false));

  let angle=0, main=true, pulled=-Infinity;
  return {root, update(t:number,dt:number,active:(id:number)=>boolean) {
    angle = T.MathUtils.damp(angle,Number(active(door.id)),5.6,dt);
    for(const {leaf,side} of leaves) leaf.rotation.y = -side*1.65*angle;
    spill.opacity = angle*.32;
    spill.visible = angle > .002;
    if (active(sw.id) !== main) {
      main=active(sw.id);
      pulled=t;
    }
    lever.rotation.x=T.MathUtils.damp(lever.rotation.x,main?-.48:.48,19,dt);
    const elapsed=Math.min(2,t-pulled);
    chain.position.set(0,-Math.sin(lever.rotation.x)*.231,.15+Math.cos(lever.rotation.x)*.231);
    chain.rotation.z=.115*Math.exp(-elapsed*3.3)*Math.sin(elapsed*11);
    jewel.color.setHex(main?0xffcc77:0x80dfff);
    pilot.material.color.copy(jewel.color);
    pilot.material.opacity=main?.58:.31;
    for(const lamp of lamps) {
      lamp.power=T.MathUtils.damp(lamp.power,Number(active(lamp.id)),9,dt);
      lamp.light.visible=lamp.power>.003;
      const intensity=lamp.light.visible?lamp.power*(1+.037*Math.sin(t*8.2+lamp.id*3)+.022*Math.sin(t*17+lamp.id)):0;
      lamp.glass.emissiveIntensity=2.75*intensity;
      lamp.pool.opacity=.62*intensity;
      lamp.glow.material.opacity=.69*intensity;
    }
  }};
}
