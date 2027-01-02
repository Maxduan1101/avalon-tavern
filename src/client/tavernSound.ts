import type { Direction } from "./bartender";

export type TavernAction = "shuffle" | "collect" | "card" | "jump" | "land" | "step" | "fart" | "dice" | "pick" | "pour" | "clink" | "open" | "close" | "switch" | "deal" | "cock" | "shot";
type Surface = "wood" | "felt" | "crate";
export interface TavernSoundOptions {
  gain?: number;
  pan?: number;
  surface?: Surface;
  speed?: number;
}

const rate = 24000;
const tau = Math.PI * 2;
const random = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
const clamp = (n: number, low = 0) => Number.isFinite(n) ? Math.max(low, Math.min(1, n)) : 0;

// Dry duration, peak ceiling, RMS target. Leave room for simultaneous players.
const levels: Record<TavernAction, [number, number, number]> = {
  shuffle: [.89,.19,.026], collect: [.39,.14,.024],
  card: [.27, .115, .018],
  open: [.86, .12, .014], close: [.58, .15, .023], switch: [.23, .14, .018],
  step: [.21, .14, .022], land: [.29, .31, .047], jump: [.26, .24, .04],
  fart: [.72, .24, .048], dice: [1.15, .28, .029],
  deal: [.34,.13,.018], cock: [.27,.18,.026], shot: [.75,.34,.049],
  pick: [.17, .085, .013], pour: [.59, .115, .019], clink: [.35, .083, .011],
};

// Synthesize each short mono clip only on first use. Bounces, fabric and room
// reflections share one source, so stopping the source also cancels the tail.
function renderClip(ctx: BaseAudioContext, action: TavernAction, surface: Surface) {
  const [seconds, ceiling, target] = levels[action];
  const buffer = ctx.createBuffer(1, Math.ceil(rate * (seconds + .1)), rate);
  const samples = buffer.getChannelData(0);

  // A short impulse exciting one resonant mode of a floorboard, die or buckle.
  function knock(at: number, hz: number, duration: number, volume: number, bend = .08) {
    const start = Math.round(at * rate), count = Math.floor(duration * rate);
    const decay = Math.exp(-5.8 / count), step = hz * tau / rate;
    let phase = 0, energy = 1;
    for (let i = 0; i < count; i++) {
      phase += step * (1 + bend * energy);
      samples[start + i] += volume * Math.min(i / 19, 1) * energy * Math.sin(phase);
      energy *= decay;
    }
  }

  // Noise between two moving low-pass filters. Short envelopes give leather
  // scuffs and little rattles, longer sweeps give the rush of air past a coat.
  function brush(at: number, duration: number, from: number, to: number, volume: number, peak = .1) {
    const start = Math.round(at * rate), count = Math.floor(duration * rate);
    let fast = 0, slow = 0;
    for (let i = 0; i < count; i++) {
      const p = i / count, noise = random(-1, 1);
      const k = (from + (to - from) * p) * tau / rate;
      fast += k / (1 + k) * (noise - fast);
      slow += k / (4 + k) * (noise - slow);
      const env = p < peak ? p / peak : (1 - p) / (1 - peak);
      samples[start + i] += volume * env * env * (fast - slow) / Math.sqrt(k);
    }
  }

  const pitch = random(.93, 1.07);
  function sole(at: number, weight: number) {
    const felt = surface === "felt", crate = surface === "crate";
    const body = pitch * (felt ? 118 : crate ? 137 : 188);
    knock(at, body, felt ? .072 : crate ? .171 : .122, weight * .64, .28);
    knock(at, body * 2.31, felt ? .03 : .071, weight * (felt ? .06 : .31));
    brush(at, .037, felt ? 680 : 3400, 260, weight * (felt ? .55 : 1.4));
    if (crate) {
      knock(at + .019, 867 * pitch, .074, weight * .21);
      brush(at + .026, .068, 2460, 670, weight * .62);
    }
  }

  switch (action) {
    case "shuffle":
      for (let i=0;i<19;i++) {
        const t=.025+i*.019+random(0,.008);
        brush(t,.042,6500,1620,.42);
        knock(t+.009,760+random(-95,95),.023,.14);
      }
      brush(.425,.24,3300,760,.36,.28);
      knock(.683,205,.115,.44);
      knock(.754,233,.078,.28);
      break;
    case "collect":
      brush(0,.32,1100,5300,.55,.42);
      knock(.296,312,.083,.33);
      break;
    case "card":
      // Paper skimming over felt, with a short snap as the edge settles.
      brush(0,.167,4400,1650,.54,.32);
      knock(.109,349*pitch,.055,.18);
      brush(.113,.052,6300,2100,.51);
      brush(.151,.095,1820,560,.23);
      break;
    case "switch":
      for (const at of [0,.044]) {
        brush(at,.027,3800,1300,.59);
        knock(at,565*pitch,.062,.68);
        knock(at+.003,1923*pitch,.099,.28);
      }
      break;
    case "open":
    case "close": {
      const opening = action === "open";
      const latch = opening ? .012 : .455;
      brush(latch,.058,3100,560,.82);
      knock(latch,342*pitch,.118,.54);
      knock(latch+.016,1640*pitch,.085,.28);
      if (!opening) knock(latch-.016,108*pitch,.134,1.06);
      // Small, uneven hinge pulses, falling in pitch under the load.
      for (let i=0; i<10; i++) {
        const at = (opening ? .096 : 0) + i*.035;
        knock(at, (395-i*15)*pitch, .106, Math.sin(i*.31)*.135, .06);
        brush(at,.07,1600,210,.1);
      }
      if (opening) brush(.108,.742,180,520,.26,.46);
      break;
    }
    case "step":
    case "land": {
      const heavy = action !== "step";
      // Heel, toe and a tiny skid. Cloth absorbs most of the bright contact.
      sole(0, 1);
      sole(random(.027, .049), heavy ? .68 : .42);
      brush(.023, heavy ? .155 : .122, surface === "felt" ? 980 : 2700, 480, .46, .31);
      if (heavy) knock(.002, 94 * pitch, .19, .67, .58);
      break;
    }
    case "jump":
      sole(0, .45);
      brush(.005, .084, 750, 2900, .84, .31);
      brush(.028, .214, 340, 1110, 1, .35);
      brush(.065, .147, 2200, 4000, .22, .36);
      break;
    case "deal":
      // Felt friction, then a light snap as the card clears the thumb.
      brush(0,.16,680,3100,.5,.46);
      brush(.127,.178,5100,1700,.69,.22);
      knock(.19,533*pitch,.056,.29,.13);
      break;
    case "cock":
      for (const at of [0,.048,.164]) {
        brush(at,.04,4600,1800,.42);
        knock(at,at===.164 ? 701:1050,.051,.69,.1);
        knock(at+.004,2401*pitch,.066,.28,.01);
      }
      break;
    case "shot":
      brush(0,.071,6600,1170,1.5,.016);
      knock(.002,84*pitch,.275,1.32,1.12);
      brush(.009,.31,2200,195,1.04,.05);
      brush(.104,.53,1100,200,.22,.065);
      knock(.118,140*pitch,.26,.2,.36);
      break;
    case "pick":
      // The base slides on the shelf before the heavy glass lifts free.
      brush(0, .076, 430, 1870, .62, .42);
      knock(.041, 173 * pitch, .082, .58, .14);
      knock(.046, 754 * pitch, .12, .26, .009);
      knock(.046, 1905 * pitch, .062, .12, .003);
      break;
    case "pour": {
      // A thin stream with irregular gulps as air enters the bottle.
      brush(0, .502, 1240, 3020, .26, .41);
      for (let at = .012; at < .4; at += random(.092, .134)) {
        const body = random(240, 370) * pitch;
        knock(at, body, .148, .63, -.62);
        knock(at + .014, body * 1.76, .088, .24, -.46);
        brush(at, .092, 420, 2150, .53, .25);
      }
      // Tiny high splashes in the receiving glass, then one last drop.
      for (let at = .036; at < .48; at += random(.013, .034)) {
        knock(at, random(850, 2160), .04, random(.048, .115), -.48);
      }
      knock(.504, 917 * pitch, .076, .23, -.65);
      break;
    }
    case "clink":
      // A brief contact and the inharmonic resonances of the tumbler rim.
      brush(0, .027, 3370, 960, .39);
      knock(0, 357 * pitch, .063, .24);
      knock(.002, 1590 * pitch, .335, .46, .001);
      knock(.002, 2598 * pitch, .195, .19, .002);
      knock(.003, 4080 * pitch, .092, .073, .001);
      break;
    case "dice": {
      brush(0, .142, 2400, 950, .46, .39);
      // Match the three contacts in Die.update. A little rattle on release
      // and several small face taps make the changing weight audible.
      for (const [at,weight] of [[.026,.18],[.076,.14],[.56,1],[.78,.69],[.89,.46],[.939,.26],[.977,.12]]) {
        const face = random(.91, 1.11);
        knock(at, 316 * face, .094, weight * .48);
        knock(at, 1565 * face, .038, weight * .55, .018);
        knock(at, 3360 * face, .029, weight * .23, .012);
        brush(at, .024, 5200, 600, weight * 1.42);
        brush(at + random(.008, .016), .017, 3900, 1300, weight * .55);
      }
      break;
    }
    case "fart": {
      // Irregular bursts of air through fluttering lips. Pitch and pressure
      // both fall, with a short break before the last puff.
      let phase = 0, air = 0, jitter = 0;
      const length = random(.47, .68), gap = random(.51, .79);
      for (let i = 0; i < length * rate; i++) {
        const t = i / rate, p = t / length;
        jitter += .009 * (random(-1, 1) - jitter);
        air += .23 * (random(-1, 1) - air);
        const pressure = Math.min(1, t * 65, (1 - p) * 4, Math.abs(p - gap) * 18);
        const flutter = Math.sin(76 * t + 7 * Math.sin(9 * t));
        phase += tau / rate * pitch * (105 - 51 * p + 10 * flutter + 135 * jitter);
        const valve = Math.sin(phase) + .55 * Math.sin(2 * phase + .3) + .23 * Math.sin(4 * phase);
        samples[i] += pressure * (.78 + .19 * flutter) * (Math.tanh(1.7 * valve) + air * .94);
      }
      brush(.004, length, 1330, 410, .41);
      break;
    }
  }

  // A few soft early reflections, then a DC blocker. Keep the mix local to
  // this clip so even a ten-player room needs only one shared output limiter.
  const dry = Math.floor(seconds * rate);
  let peak = 0, power = 0, dc = 0;
  for (let i = samples.length - 1; i >= 0; i--) {
    if (i >= dry) samples[i] = 0;
    if (i >= 338) samples[i] += .106 * samples[i - 338];
    if (i >= 727) samples[i] += .071 * samples[i - 727];
    if (i >= 1346) samples[i] -= .043 * samples[i - 1346];
  }
  for (let i = 0; i < samples.length; i++) {
    dc += .009 * (samples[i] - dc);
    const value = samples[i] -= dc;
    peak = Math.max(peak, Math.abs(value));
    power += value * value;
  }
  if (!peak) return buffer;
  const scale = Math.min(ceiling / peak, target / Math.sqrt(power / dry));
  for (let i = 0; i < samples.length; i++) samples[i] *= scale;
  return buffer;
}

export class TavernSound {
  private context?: AudioContext;
  private output?: WaveShaperNode;
  private voices = new Set<AudioBufferSourceNode>();
  private clips = new Map<string, AudioBuffer>();
  private variants = new Map<string, number>();
  private armed = false;
  private draft?: {source:AudioBufferSourceNode; volume:GainNode; pan:StereoPannerNode};
  private windBuffer?: AudioBuffer;

  // One looping sound for the strongest draught, regardless of how many
  // windows are open. The room handles distance and the camera handles pan.
  wind(strength: number, pan = 0) {
    const ctx = this.context;
    if (!ctx || !this.output || !this.enabled || document.hidden) return;
    if (!this.draft && strength > .01) {
      if (!this.windBuffer) {
        const buffer = ctx.createBuffer(1,rate*6,rate);
        const data = buffer.getChannelData(0);
        let air=0, slow=0;
        for (let i=0;i<data.length;i++) {
          const phase = tau*i/data.length;
          const gust = .6+.18*Math.sin(2*phase)+.15*Math.sin(5*phase);
          air += (.063+.096*gust)*(random(-1,1)-air);
          slow += .029*(air-slow);
          data[i]=(air-slow)*gust*.16*Math.min(1,i/240,(data.length-1-i)/240);
        }
        this.windBuffer=buffer;
      }
      const source=ctx.createBufferSource(), volume=ctx.createGain(), stereo=ctx.createStereoPanner();
      source.buffer=this.windBuffer; source.loop=true; volume.gain.value=0;
      source.connect(volume).connect(stereo).connect(this.output);
      source.start();
      this.draft={source,volume,pan:stereo};
    }
    const draft=this.draft;
    if (!draft) return;
    if (strength<=0 && draft.volume.gain.value<.0005) {
      this.stopWind();
      return;
    }
    draft.volume.gain.setTargetAtTime(clamp(strength),ctx.currentTime,.18);
    draft.pan.pan.setTargetAtTime(clamp(pan,-1),ctx.currentTime,.12);
  }

  stopWind() {
    if (!this.draft) return;
    this.draft.source.stop();
    this.draft.source.disconnect();
    this.draft=undefined;
  }

  get enabled() { return this.armed && this.context?.state === "running"; }

  private cueKey = "";
  private speech?:AudioBufferSourceNode;
  private prompt?: {cue:Direction["cue"]; start:number};
  private muted = false;

  // Browser audio must start on a real interaction. A deliberate mute always wins.
  unlock() {
    if (this.muted || this.armed || typeof AudioContext === "undefined") return;
    void this.toggle().catch(() => {});
  }

  private hush() {
    if (!this.speech) return;
    this.speech.stop();
    this.speech.disconnect();
    this.voices.delete(this.speech);
    this.speech = undefined;
  }

  guide(cue?:Direction["cue"], phase="") {
    const key = cue ? phase + ":" + cue : "";
    if (this.cueKey === key) return;
    this.cueKey = key;
    this.hush();
    this.prompt = cue ? {cue,start:performance.now()} : undefined;
    if (this.enabled && cue) void this.speak(cue);
  }

  // Only public steps request audio. Never fetch a cue based on a private role.
  private async speak(cue:Direction["cue"]) {
    const ctx = this.context, current = this.prompt;
    if (!ctx || !this.output || !current || document.hidden) return;
    try {
      const url = "/assets/host/" + cue + ".m4a";
      let buffer = this.clips.get(url);
      if (!buffer) {
        const response = await fetch(url);
        if (!response.ok) return;
        buffer = await ctx.decodeAudioData(await response.arrayBuffer());
        this.clips.set(url,buffer);
      }
      const due = current.start - performance.now();
      if (current !== this.prompt || !this.enabled || document.hidden || due < (cue === "shuffle" ? -420 : -1900)) return;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(this.output);
      this.voices.add(source);
      this.speech = source;
      source.onended=()=>{
        this.voices.delete(source);
        if (this.speech === source) this.speech = undefined;
        source.disconnect();
      };
      source.start(ctx.currentTime);
    } catch { /* Captions and controls remain usable if the browser can't decode AAC. */ }
  }

  private stop = () => {
    this.speech = undefined;
    this.stopWind();
    for (const source of this.voices) {
      source.stop();
      source.disconnect();
    }
    this.voices.clear();
  };

  private visibilityChanged = () => {
    if (document.hidden) this.stop();
  };

  async toggle() {
    if (this.armed && this.context) {
      this.muted=true;
      this.armed = false;
      document.removeEventListener("visibilitychange", this.visibilityChanged);
      this.stop();
      await this.context.suspend();
      return;
    }
    if (!this.context || this.context.state === "closed") {
      const ctx = this.context = new AudioContext({ latencyHint: "interactive" });
      const limiter = this.output = ctx.createWaveShaper();
      limiter.curve = Float32Array.from({ length: 2049 }, (_, i) => .82 * Math.tanh((i - 1024) / 840));
      limiter.connect(ctx.destination);
      ctx.onstatechange = () => { if (ctx.state !== "running") this.stop(); };
    }
    this.muted = false;
    this.armed = true;
    document.addEventListener("visibilitychange", this.visibilityChanged);
    try {
      const pending = this.prompt;
      await this.context.resume();
      if (pending && pending === this.prompt) void this.speak(pending.cue);
    } catch (error) {
      this.armed = false;
      document.removeEventListener("visibilitychange", this.visibilityChanged);
      throw error;
    }
  }

  play(action: TavernAction, options: TavernSoundOptions = {}) {
    const ctx = this.context;
    const gain = clamp(options.gain ?? 1);
    if (!ctx || !this.output || !this.enabled || document.hidden || !gain) return;
    // Reserve capacity for gestures even when the whole table runs at once.
    const busy = this.voices.size;
    if (busy >= (action === "step" ? 5 : 14)) return;
    const speed = clamp(options.speed ?? .5);
    const surface = options.surface ?? "wood";
    const family = action === "step" || action === "land" || action === "jump"
      ? action + surface : action;
    const index = ((this.variants.get(family) ?? -1) + 1) % 3;
    this.variants.set(family, index);
    const key = family + index;
    if (!this.clips.has(key)) this.clips.set(key, renderClip(ctx, action, surface));
    const source = ctx.createBufferSource(), level = ctx.createGain();
    source.buffer = this.clips.get(key)!;
    source.playbackRate.value = action === "dice" ? 1 : .94 + .12 * speed + random(-.028, .028);
    const weight = action === "step" ? (.62 + .38 * speed) * (surface === "felt" ? .72 : 1) : 1;
    level.gain.value = gain * weight / Math.sqrt(1 + .24 * busy);
    source.connect(level);
    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(options.pan ?? 0, -1);
    level.connect(pan).connect(this.output);
    this.voices.add(source);
    source.onended = () => {
      this.voices.delete(source);
      source.disconnect();
      level.disconnect();
      pan.disconnect();
    };
    // Counter tips the bottle for 38% of its 1.24 s animation before liquid flows.
    // Scheduling on the audio clock lets mute and page hide cancel even a pending pour.
    if (action === "pour") source.start(ctx.currentTime + 1.24 * .38);
    else source.start();
  }
}
