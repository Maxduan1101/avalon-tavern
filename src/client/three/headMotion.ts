import { MathUtils, Vector3 } from "three";
import { MAX_REACH, type HeadPose } from "../../shared/tavern";
const { clamp } = MathUtils;
const movement = new Set(["KeyW","KeyS","KeyA","KeyD","ArrowLeft","ArrowRight","ArrowUp","ArrowDown"]);
const keys = new Set([...movement,"KeyR","KeyO","Digit1","Digit2","Digit3","Digit4"]);
const neutral = (): HeadPose => ({ x:0, y:0, z:0, yaw:0, pitch:0, wave:0, mouth:0 });

/** Positions are relative to the chair, never a destination player or world movement. */
export class HeadMotion {
  private enabled = true;
  private pressed = new Map<string,string>();
  private offset = new Vector3();
  private returning = false;
  private action = "";
  private started = 0;
  private lastSent = -Infinity;
  private previous = neutral();
  readonly pose = neutral();

  get movementEnabled() { return this.enabled; }
  set movementEnabled(value: boolean) {
    this.enabled = value;
    if (!value) {
      // Release both touch and keyboard inputs. Re-enabling requires a fresh press.
      for (const [source,code] of this.pressed) if (movement.has(code)) this.release(source);
      this.returning = true;
    }
  }

  blocked(code: string) { return !this.enabled && movement.has(code); }

  press(code: string, now: number, source = code) {
    if (!keys.has(code)) return false;
    if (this.blocked(code)) return true;
    this.pressed.set(source,code);
    if (code === "KeyR") {
      this.returning = true;
      this.action = "";
    } else if (code.startsWith("Digit")) {
      this.action = code;
      this.started = now;
    } else if (code !== "KeyO") this.returning = false;
    return true;
  }
  release(source: string) { this.pressed.delete(source); }
  blur() { this.pressed.clear(); }
  reset() {
    this.blur();
    this.action = "";
    this.returning = false;
    this.offset.set(0,0,0);
    Object.assign(this.pose,neutral());
  }

  update(dt: number, now: number, yaw: number, pitch: number) {
    const held = new Set(this.pressed.values());
    const p = this.offset;
    if (this.returning) {
      p.multiplyScalar(Math.exp(-dt*13));
      if (p.length() < .008) { p.set(0,0,0); this.returning = false; }
    } else {
      // Turning while stopped leaves the nose in place. S always shortens
      // the displacement, including after turning away from the chair.
      const right = Number(held.has("KeyD") || held.has("ArrowRight")) - Number(held.has("KeyA") || held.has("ArrowLeft"));
      const rise = Number(held.has("ArrowUp")) - Number(held.has("ArrowDown"));
      const forward = Number(held.has("KeyW"));
      const distance = dt*3.65/Math.max(1,Math.hypot(right,rise,forward));
      p.x += (forward*Math.sin(yaw)*Math.cos(pitch)-right*Math.cos(yaw))*distance;
      p.z += (forward*Math.cos(yaw)*Math.cos(pitch)+right*Math.sin(yaw))*distance;
      p.y += (rise*.7-forward*Math.sin(pitch))*distance;
      if (held.has("KeyS")) p.setLength(Math.max(0,p.length()-dt*4.3));
      p.y = clamp(p.y,-.58,2.1);
      p.clampLength(0,MAX_REACH);
    }
    const u = clamp((now-this.started)/950,0,1);
    const peak = Math.sin(Math.PI*u);
    const cycle = Math.sin(Math.PI*4*u)*peak;
    if (u === 1) this.action = "";
    // The camera can still look around independently of the player's head.
    const look = this.enabled ? Math.atan2(Math.sin(yaw),Math.cos(yaw)) : 0;
    // Near the seat a downward reach compresses against the shoulders.
    // Apply this only to the output so S and R follow the same path back,
    // and the camera, local model and other players see the same height.
    const clearance = MathUtils.smoothstep(Math.hypot(p.x,p.z),0,.84);
    const height = p.y<0 ? p.y*(.15+.85*clearance) : p.y;
    Object.assign(this.pose, {
      x:p.x,y:height,z:p.z,
      yaw:clamp(look + (this.action === "Digit2" ? cycle*.81 : 0), -1.56,1.56),
      pitch:clamp((this.enabled ? pitch : 0) + (this.action === "Digit3" ? cycle*.52+.12*peak : 0), -1.2,1.2),
      wave:this.action === "Digit1" ? Math.min(1,peak*2) : 0,
      mouth:held.has("KeyO") ? 1 : this.action === "Digit4" ? peak : 0,
    });
    return this.pose;
  }

  // Re-send held poses at low frequency to repair drops and support late joins.
  packet(now: number) {
    if (now-this.lastSent < 125) return;
    const pose = {...this.pose};
    const fields = Object.keys(pose) as (keyof HeadPose)[];
    for (const field of fields) pose[field] = Math.round(pose[field]*1000)/1000;
    if (fields.every(k => pose[k] === this.previous[k]) &&
        (now-this.lastSent < 950 || fields.every(k => pose[k] === 0))) return;
    this.previous = pose;
    this.lastSent = now;
    return pose;
  }
}
