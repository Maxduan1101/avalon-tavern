import * as T from "three";
import { BAR, TABLE, seatSpot } from "../../shared/floorPlan";
import { revealLayout } from "./showdown";
import { SEAL_MS, TURN_MS, turnAt, revealedAt, dealCues, dealLandingMs, dealReleaseMs, shuffleMs, type DealRound } from "../../shared/dealClock";
import { makeSteward } from "./steward";

export { dealDuration, dealLandingMs, dealReleaseMs, shuffleMs, type DealRound } from "../../shared/dealClock";

const { visits, lead, walk, pause, draw, slide, pairGap, returnTime, before, arrive, takes } = dealCues;

const { sin, cos, PI } = Math;
const { lerp, clamp, smoothstep:smooth } = T.MathUtils;
const home = new T.Vector3(2.86,0,BAR.front+1.19);
const down = new T.Vector3(0,-1,0);
const tau=2*PI;

// At smaller tables the keeper can step all the way to the rail. At a full
// table he stands a little farther back in the gap between the two chairs.
export function dealerSpot(count:number,index=0) {
  const crowd=clamp((count-5)/5,0,1);
  return {...seatSpot(index+.39+.11*crowd,count,3.893+.697*crowd),y:0};
}

function link(node:T.Group,start:T.Vector3,end:T.Vector3) {
  node.position.copy(start);
  const v=axis.subVectors(end,start);
  node.scale.y=v.length();
  node.quaternion.setFromUnitVectors(down,v.normalize());
}
const axis=new T.Vector3(), elbow=new T.Vector3(), start=new T.Vector3(), tip=new T.Vector3();
const grip=new T.Vector3(), deckPos=new T.Vector3(), palm=new T.Vector3(), stepPos=new T.Vector3();

// A two-link arm, with a soft extension for the far edge of a crowded table.
function bend(a:T.Group,b:T.Group,hinge:T.Vector3,length:number) {
  axis.subVectors(tip,start).normalize();
  hinge.addScaledVector(axis,-axis.dot(hinge)).normalize();
  hinge.multiplyScalar(Math.sqrt(Math.max(.001,length**2-start.distanceToSquared(tip)*.25)));
  hinge.addScaledVector(start,.5).addScaledVector(tip,.5);
  link(a,start,hinge); link(b,hinge,tip);
}

export class Dealer {
  private readonly keeper=makeSteward();
  readonly root=this.keeper.root;
  private elapsed=Infinity;
  private count=1;
  private spot=dealerSpot(1);
  private round?:DealRound;
  private handoff=new T.Vector3();
  private deckTop=new T.Vector3();
  private pickup=new T.Vector3();

  constructor(){this.update(0,Infinity,1);}

  update(now:number,elapsedMs:number,count:number,round?:DealRound,atTable=false) {
    count=Math.max(count,1);
    if(count!==this.count){this.count=count;this.spot=dealerSpot(count);}
    this.elapsed=elapsedMs;
    this.round=round;
    const {root,chest,head,eyes,limbs,deck,split}=this.keeper;
    const t=now*.001, age=Math.max(0,elapsedMs);
    const waiting=!Number.isFinite(age);
    const collect=!!round?.collect;
    const clock=collect||waiting ? 0 : age;
    const last=arrive(count,count,round);
    const stop=pause(round),travel=walk(count,round);
    // Locate this frame even when the tab resumed halfway through the deal.
    let i=0,stationTime=lead(round);
    while(i<count){
      const next=stationTime+(takes(i,round)?stop:0)+travel;
      if(clock<next) break;
      stationTime=next;i++;
    }
    const local=clock-stationTime;
    const moving=local-(takes(i,round)?stop:0);
    const progress=i>=count?0:clamp(moving/travel,0,1);
    const arriving=!waiting&&!round&&age<lead(round);
    // Leave the gap at a serving stop, round the back of the next chair
    // and step in again. Stay in the aisle when passing a non-team seat.
    const leave=i===0||takes(i,round);
    const approachSeat=i+1>=count||takes(i+1,round);
    const route=arriving?smooth(age,0,lead(round)):progress;
    const along=arriving?0:progress;
    const stepOut=leave?smooth(along,0,.305):1;
    const stepIn=approachSeat?smooth(along,.73,1):0;
    const aisle=i>=count||waiting||collect ? 0 : stepOut-stepIn;
    const walkWeight=arriving?sin(PI*route):Math.sqrt(aisle);
    const angle=this.spot.angle+tau*(i+along)/count;
    const radius=lerp(Math.hypot(this.spot.x,this.spot.z),5.61,aisle);
    root.position.set(radius*sin(angle),0,-radius*cos(angle));
    const bar=waiting&&!atTable;
    if(arriving)root.position.lerp(home,1-route);
    else if(bar)root.position.copy(home);
    const yaw=bar ? -.25 : -angle;
    const approach=Math.atan2(this.spot.x-home.x,this.spot.z-home.z);
    const turning=arriving ? approach-yaw : 1.23;
    root.rotation.y=yaw+turning*walkWeight;
    const steps=arriving ? 3 : 2*Math.round(15/count);
    const beat=route*steps*PI;
    const bob=walkWeight*(.024-.065*cos(2*beat));
    const active=waiting ? 0 : collect ? 1 : smooth(age,0,round?96:350)*(1-smooth(age,last-259,last+119));
    const atSeat=i<count && takes(i,round) && local>=0 && local<stop;
    const bow=atSeat ? smooth(local,0,draw(round))*(1-smooth(local,stop-135,stop)) : 0;
    const shuffle=round&&collect ? age-shuffleMs(count,round) : -Infinity;
    const gather=collect ? smooth(age,0,341)*(1-smooth(shuffle,-225,0)) : 0;
    const splitBeat=shuffle>=0&&shuffle<890 ? Math.sin(PI*shuffle/445)**2 : 0;
    const handling=collect ? smooth(shuffle,-328,0)*(1-smooth(shuffle,815,1002)) : active;
    const n = round?.seats.length ?? 0;
    const reveal = collect ? age+SEAL_MS : -Infinity;
    const gesture = smooth(shuffle,865,1250)*(1-smooth(reveal,revealedAt(n),revealedAt(n)+400));
    const lean=bow+gather+gesture*1.03;
    chest.position.set(.025*walkWeight*cos(beat),1.039+bob-.073*lean+.009*sin(t*2),.19*gesture);
    chest.rotation.set(.067*walkWeight+.279*lean,-.104*bow,.022*walkWeight*sin(beat));
    head.rotation.set(.014+.174*lean+.108*splitBeat,.118*sin(.79*t)*(1-active)-.191*bow,.014*sin(t*.83));
    eyes.scale.y=1-.945*(1-smooth(Math.abs((now%4139)-2210),14,67));

    const depth=Math.hypot(this.spot.x,this.spot.z)-2.991;
    this.handoff.set(-.597,TABLE.top+.018,depth);
    this.pickup.set(0,TABLE.top+.025,depth+.164);
    this.deckTop.set(.285,1.635+bob*.48,.825);
    const packets=visits(count,round);
    const dealt=before(i,round)+(atSeat ? clamp(local/stop,0,1):0);
    const shrink=collect ? 1 : 1-.87*clamp(dealt/Math.max(1,packets),0,1);
    deckPos.copy(this.deckTop);
    if(collect)deckPos.lerp(this.pickup,1-smooth(shuffle,-337,0));
    deckPos.x-=splitBeat*.021+(.285*handling*Number(collect));
    for(const [j,block] of [deck,split].entries()){
      const s=j?-1:1;
      block.visible=handling>.001;
      block.position.copy(deckPos);
      block.position.x+=s*.304*splitBeat;
      block.position.y+=(.065*j-.118)*shrink*handling+splitBeat*(.04+.133*j);
      block.rotation.z=-s*.29*splitBeat;
      block.rotation.y=splitBeat*(.062+.067*s);
      block.scale.set(handling,handling*shrink,handling);
    }

    // The gloves hold the pack from below and peel one leaf at a time.
    const reset=draw(round)+returnTime;
    const second=round&&local>=reset;
    const reach=atSeat ? second
      ? smooth(local,reset,draw(round)+pairGap)*(1-smooth(local,draw(round)+pairGap,stop))
      : smooth(local,0,draw(round))*(1-smooth(local,draw(round),round?reset:stop)) : 0;
    grip.lerpVectors(this.deckTop,this.handoff,reach);
    for(const {s,arm,fore,hand,thigh,shin,foot} of limbs){
      // Alternate the feet and keep the supporting sole planted on the floor.
      const swing=-s*sin(beat),high=Math.max(0,-s*cos(beat))*walkWeight;
      stepPos.set(.185*s,.132+.24*high,.47*swing*walkWeight);
      foot.position.copy(stepPos);
      foot.rotation.set(.168*high,.073*s,0);
      start.set(chest.position.x+.167*s,chest.position.y,0);
      tip.copy(stepPos);
      bend(thigh,shin,elbow.set(.074*s,0,1),.472);

      start.set(.372*s,.804,0).applyQuaternion(chest.quaternion).add(chest.position);
      palm.set(s*.477,.88+bob,.212-.309*swing*walkWeight);
      if(collect){
        tip.set(s*(.395-.175*gather),1.59-.32*gather, .613+(depth-.528)*gather);
        palm.lerp(tip,smooth(age,0,291)*(1-smooth(shuffle,791,1019)));
        tip.copy(deckPos).add(axis.set(s*(.128+.304*splitBeat),s<0?.064+.171*splitBeat:-.162+.04*splitBeat,.016));
        palm.lerp(tip,handling);
        if (gesture) {
          palm.lerp(axis.set(s*.48,1.34,depth+.02),gesture);
          // Pinch the far corner on the rising side. The glove and paper
          // share the same angle even when rendering skips frames.
          for (let index=0; index<n; index++) {
            const beat = reveal-turnAt(n,index);
            if (beat < -181 || beat > TURN_MS+170) continue;
            const {x,z,side,height,flip,tilt,roll} = revealLayout(n,index,reveal);
            if (side!==s) continue;
            const edge = s*.181*(flip<.5 ? 1 : -1);
            const curl = -edge*sin(roll);
            const angle = tilt-PI/2;
            tip.set(x+edge*cos(roll),height+.09+.34*cos(angle)-curl*sin(angle),
              depth+2.991+z+.34*sin(angle)+curl*cos(angle));
            palm.lerp(tip,smooth(beat,-181,25)*(1-smooth(beat,TURN_MS*.64,TURN_MS+170)));
          }
        }
      } else if(s>0){
        tip.copy(deckPos);tip.y-=.078+.112*shrink;tip.z-=.039;
        palm.lerp(tip,active);
      } else {
        tip.copy(grip);tip.y+=.089;tip.z-=.071;
        palm.lerp(tip,active);
      }
      hand.position.copy(palm);
      hand.rotation.set(1.42*(1-Math.max(handling,gather,gesture*.85)),.173*s,s*.112);
      tip.copy(palm);tip.z-=.048;
      bend(arm,fore,elbow.set(.658*s,-1,-.235),.536);
    }
  }

  /** Set the card's rest transform before each call. Only card backs are
   * handled here. The player owns the card again after it touches down. */
  dealCard(index:number,card:T.Group,rest:T.Vector3,copy=0) {
    const {round,count,elapsed}=this;
    if(!takes(index,round)||!Number.isFinite(elapsed))return false;
    const release=dealReleaseMs(index,count,round,copy);
    const landed=dealLandingMs(index,count,round,copy);
    if(round?.collect){
      if(elapsed<release)return false;
      if(elapsed>=shuffleMs(count,round)-262){card.visible=false;return true;}
      // Return face down along the outer band of felt, clear of the candles.
      const u=smooth(elapsed,release,landed);
      const a=Math.atan2(rest.x,-rest.z);
      const delta=this.spot.angle-a;
      const turn=Math.atan2(sin(delta),cos(delta));
      const r=lerp(Math.hypot(rest.x,rest.z),2.827,u);
      card.position.set(r*sin(a+u*turn),lerp(rest.y,this.pickup.y+.002*index,u)+.022*sin(PI*u),-r*cos(a+u*turn));
      card.rotation.y-=turn*u;
      return true;
    }
    if(elapsed>=landed)return false;
    const phase=elapsed-release;
    const drawTime=copy ? pairGap-returnTime : draw(round);
    if(phase < -drawTime){card.visible=false;return true;}
    card.visible=true;
    // Advance from underneath the dealing glove to the edge of the felt.
    card.position.lerpVectors(this.deckTop,this.handoff,smooth(phase,-drawTime,0));
    const {x,y,z}=card.position;
    const a=this.spot.angle+tau*index/count;
    const r=Math.hypot(this.spot.x,this.spot.z);
    card.position.set((r-z)*sin(a)+x*cos(a),y,-(r-z)*cos(a)+x*sin(a));
    const u=1-(1-clamp(phase/slide(round),0,1))**2;
    card.position.lerp(rest,u);
    card.rotation.y+=(1-u)*(-this.spot.angle+.106);
    return true;
  }
}
