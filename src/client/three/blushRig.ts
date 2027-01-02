// Adapted from Avalon-Rose-Rigged (MIT). Keep the exported skeleton names.
import * as T from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { zAt as faceDepth } from "./blush";

type Limb={s:number;arm:T.Group;paw:T.Group;leg:T.Group;foot:T.Group};
type Driver={chest:T.Group;coat:T.Group;head:T.Group;limbs:Limb[];skirt:T.Mesh};
type Part={name:string;geo:T.BufferGeometry;mat:T.Material};
type Weight=(x:number,y:number,z:number)=>[string,string?,number?];
const cache=new WeakMap<object,Part[]>();
const smooth=T.MathUtils.smoothstep;
const rigid=(name:string):Weight=>()=>[name];
const thread=new T.MeshStandardMaterial({vertexColors:true,roughness:.79});

// Bake neutral joint coordinates before adding any animation or player transform.
// Vertex buffers are shared by the wardrobe. Skeletons and shapes are per player.
function build(d:Driver,id:Map<string,number>){
  const body:T.BufferGeometry[]=[],lids:T.BufferGeometry[]=[];
  const headMatrix=d.head.matrixWorld.clone().invert();
  const bake=(m:T.Mesh,weights:Weight)=>{
    const g=new T.BufferGeometry().copy(m.geometry);
    const transform=m.matrixWorld;
    g.applyMatrix4(transform);
    const pos=g.getAttribute("position"),norm=g.getAttribute("normal");
    const ids:number[]=[],ws:number[]=[];
    for(let i=0;i<pos.count;i++){
      const [a,b,t=0]=weights(pos.getX(i),pos.getY(i),pos.getZ(i));
      ids.push(t===1?0:id.get(a)!,b&&t>0?id.get(b)!:0,0,0);
      ws.push(1-t,t,0,0);
      if(norm.getX(i)**2+norm.getY(i)**2+norm.getZ(i)**2<.001)norm.setXYZ(i,0,0,1);
    }
    if(transform.determinant()<0 && g.index){
      const f=g.index.array;
      for(let j=0;j<f.length;j+=3)[f[j],f[j+1]]=[f[j+1],f[j]];
    }
    g.setAttribute("skinIndex",new T.Uint16BufferAttribute(ids,4));
    g.setAttribute("skinWeight",new T.Float32BufferAttribute(ws,4));
    return g;
  };
  function add(node:T.Object3D,weights:Weight){
    for(const m of node.children)if(m instanceof T.Mesh)body.push(bake(m,weights));
  }
  const local=new T.Vector3();
  add(d.head,(x,y,z)=>{
    local.set(x,y,z).applyMatrix4(headMatrix);
    const w=smooth(-local.y,.21,.91)*smooth(.28-local.z,.05,.4);
    return w>0?["Head","HairBack",w]:["Head"];
  });
  for(const child of d.head.children){
    if(child.userData.wiggle)add(child,rigid(child.position.x<0?"Lock_R":"Lock_L"));
    if(!child.userData.eye)continue;
    for(const m of child.children){
      if(!(m instanceof T.Mesh))continue;
      const g=bake(m,rigid("Head"));
      const open=g.getAttribute("position"),closed=open.clone();
      for(let i=0;i<open.count;i++){
        const p=local.fromBufferAttribute(open,i).applyMatrix4(headMatrix);
        if(child.userData.closed){
          open.setZ(i,open.getZ(i)-.043);
        }else{
          // Collapse each iris towards the lash line and tuck it under the cheek.
          p.y=-.202+.02*(p.y+.202);
          p.z=faceDepth(p.x,p.y)-.013;
          p.applyMatrix4(d.head.matrixWorld);
          closed.setXYZ(i,p.x,p.y,p.z);
        }
      }
      g.morphAttributes.position=[closed];
      lids.push(g);
    }
  }
  add(d.coat,(_,y)=>y>1.345?["Chest","Neck",smooth(y,1.345,1.475)]:["Spine","Chest",smooth(y,.836,1.2)]);
  for(const {s,arm,paw,leg,foot} of d.limbs){
    const side=s<0?"_R":"_L",up="UpperArm"+side,low="Forearm"+side;
    const femur="Thigh"+side,shin="Shin"+side;
    add(arm,(_,y)=>[up,low,.5*(1-smooth(y,.91,1.05))]);
    add(paw,(_,y)=>y<.8?[low,"Hand"+side,1-smooth(y,.655,.786)]:[low,up,.5*smooth(y,.91,1.05)]);
    add(leg,(_,y)=>y>.664?[femur,"Hips",.28*smooth(y,.664,.82)]:[femur,shin,.5*(1-smooth(y,.396,.543))]);
    add(foot,(_,y)=>y<.34?[shin,"Foot"+side,1-smooth(y,.132,.253)]:
      [shin,femur,.5*smooth(y,.396,.543)]);
  }
  // The skirt lives in chest space, identity in the bind pose.
  const skirt=bake(d.skirt,rigid("Spine"));
  return [{name:"RoseBody",geo:mergeGeometries(body),mat:thread},
    {name:"Lashes",geo:mergeGeometries(lids),mat:thread},
    {name:"Pleats",geo:skirt,mat:thread}];
}

export function bindBlush(driver:Driver,key:object){
  const {chest,head,skirt,limbs}=driver;
  const rig=new T.Group();rig.name="Rose";
  const bones:T.Bone[]=[];
  function joint(parent:T.Object3D,name:string,x=0,y=0,z=0){
    const b=new T.Bone();b.name=name;b.position.set(x,y,z);parent.add(b);bones.push(b);return b;
  }
  const root=joint(rig,"Root"),hips=joint(root,"Hips",0,.793);
  const spine=joint(hips,"Spine",0,.007),upper=joint(spine,"Chest",0,.34);
  const neck=joint(upper,"Neck",0,.25),skull=joint(neck,"Head",0,head.position.y-1.39,head.position.z);
  // The painted smile stays in the skin. Attach the open mouth to the rendered skull.
  const mouth=head.children.find(g=>g.userData.mouth==="laugh")!;
  const lips=mouth.clone();
  lips.scale.copy(head.scale);
  skull.add(lips);
  const back=joint(skull,"HairBack",0,-.21,-.42);
  const locks=head.children.filter(g=>g.userData.wiggle).map(g=>{
    const b=joint(skull,g.position.x<0?"Lock_R":"Lock_L");
    b.position.copy(g.position).multiplyScalar(head.scale.x);
    return {b,g};
  });
  const links=limbs.map(l=>{
    const side=l.s<0?"_R":"_L";
    const shoulder=joint(upper,"Clavicle"+side,l.s*.102,.111);
    const arm=joint(shoulder,"UpperArm"+side,l.arm.position.x-shoulder.position.x);
    const fore=joint(arm,"Forearm"+side,0,l.paw.position.y);
    const hand=joint(fore,"Hand"+side,0,-.274);
    joint(hand,"Grip"+side,0,-.152,.086);
    const leg=joint(hips,"Thigh"+side,l.leg.position.x);
    const shin=joint(leg,"Shin"+side,0,l.foot.position.y);
    joint(shin,"Foot"+side,0,-.303,.018);
    return {l,arm,fore,leg,shin,shoulder};
  });
  rig.updateMatrixWorld(true);
  const skeleton=new T.Skeleton(bones);
  let parts=cache.get(key);
  if(!parts){
    chest.updateWorldMatrix(true,true);
    limbs.forEach(l=>l.leg.updateWorldMatrix(true,true));
    parts=build(driver,new Map(bones.map((b,i)=>[b.name,i])));
    cache.set(key,parts);
  }
  const skins=parts.map(p=>{
    const mesh=new T.SkinnedMesh(p.geo,p.mat);
    mesh.name=p.name;mesh.castShadow=mesh.receiveShadow=true;
    mesh.bind(skeleton,new T.Matrix4());
    mesh.boundingSphere=new T.Sphere(new T.Vector3(0,1.25,0),3.6);
    // A head can be visible across the table even when its seat is offscreen.
    if (p.name !== "Pleats") mesh.frustumCulled=false;
    if(p.name==="Lashes")mesh.morphTargetDictionary={Blink:0};
    if(p.name==="Pleats")mesh.morphTargetDictionary={Fold_R:0,Fold_L:1};
    rig.add(mesh);
    return mesh;
  });
  const waist=new T.Vector3(0,.8,0);
  const follow=(phase:number,run:number,jump:number,blink:number)=>{
    hips.position.y=limbs[0].leg.position.y;
    spine.position.copy(waist).applyQuaternion(chest.quaternion).add(chest.position).sub(hips.position);
    spine.quaternion.copy(chest.quaternion);
    skull.position.copy(head.position);
    skull.position.y -= 1.39;
    skull.quaternion.copy(head.quaternion);
    lips.visible=mouth.visible;
    back.rotation.x=.021*Math.sin(phase)+.067*run+.085*jump;
    back.rotation.z=-head.rotation.z*.32;
    back.rotation.y=-head.rotation.y*.18;
    for(const {b,g} of locks)b.quaternion.copy(g.quaternion);
    for(const {l,arm,fore,leg,shin,shoulder} of links){
      arm.position.copy(l.arm.position).sub(shoulder.position);
      arm.position.y-=1.14;
      arm.quaternion.copy(l.arm.quaternion);
      fore.quaternion.copy(l.paw.quaternion);
      leg.quaternion.copy(l.leg.quaternion);
      shin.quaternion.copy(l.foot.quaternion);
    }
    skins[1].morphTargetInfluences![0]=1-smooth(blink,.025,.093);
    for(let i=0;i<2;i++)skins[2].morphTargetInfluences![i]=skirt.morphTargetInfluences![i];
  };
  return {rig,skins,skeleton,follow,dispose:()=>skeleton.dispose()};
}
