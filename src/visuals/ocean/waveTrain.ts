import { solveWaveNumberWasm } from '../../engine/wasmKernel';
import { TIDE_STATIONS } from '../../engine/tides';
import type { BeachHourForecast, BeachProfile } from '../../types/waves';

export const TAU = Math.PI * 2;
const G = 9.80665;
export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
export function smooth(a: number, b: number, x: number) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
export const RAD = Math.PI / 180;
export const FOV_MAP = 2 * Math.atan(1 / 3) / RAD;
export const angle = (x: number) => Math.atan2(Math.sin(x), Math.cos(x));
export const samples = 2048;
export const spacing = 0.5;
export const maxDistance = (samples - 1) * spacing;

// A 3 s, 18 m wave cannot propagate. Keep the requested height for the
// sandbox, disclose the minimum sustainable period instead of speeding up.
export function propagationPeriod(height: number, requested: number) {
  const k = .34 / Math.max(.001, height * .54);
  const limit = TAU / Math.sqrt(G * k * Math.tanh(k * height / .78));
  return Math.max(requested, height > 0 ? limit : 0);
}

/** Positive seaward. The upper beach face is steeper than the subtidal slope.
 * The OSM shoreline is used as the horizontal datum, not a local bathymetric survey. */
// Nai Harn: steep upper beach joined to a low-tide terrace. Dimensions are
// a working profile inferred from reported conditions, not a sounding.
export function bedElevation(d: number, slope: number, terrace = false) {
  if (terrace) {
    // Smooth integrals of slope transitions. The seabed never moves with tide.
    const soft = (x:number) => .5*(x+Math.sqrt(x*x+2.25));
    return -.060*d - .188*(soft(d+8)-soft(8)) + .226*(soft(d-2.6)-soft(-2.6))
      - .037*(soft(d-47)-soft(-47));
  }
  const face = Math.max(.072, slope * 1.24);
  if (d < 0) return -face * d;
  return -slope * d - (face - slope) * 13 * (1 - Math.exp(-d / 13));
}

function waterline(tide: number, slope: number, terrace=false) {
  let lo = -80, hi = 1600;
  for (let i = 0; i < 22; i++) {
    const m = (lo + hi) / 2;
    if (bedElevation(m, slope, terrace) < tide) hi = m;
    else lo = m;
  }
  return (lo + hi) / 2;
}

export function setEnvelope(seconds: number, x=0, delay=0) {
  const t=seconds+delay;
  const envelope=.791+.317*Math.cos(.076*t+.023*x)+.215*Math.cos(.049*t-1.42-.031*x)
    +.153*Math.cos(.156*t+1.9+.052*x)+.137*Math.sin(.109*t+.76-.013*x);
  // A narrower, oblique group periodically reinforces one member of a set.
  // Local time includes the travel delay. Use the same packet in waveSet().
  const beat=.5+.5*Math.cos(.149*t-.017*x+.49*Math.sin(.056*t-.018*x)-3.18);
  return clamp(envelope*(.86+.92*beat**16),.27,2.1);
}

export interface WaveSetup {
  tsunami?: boolean;
  terrace?: boolean;
  phuket?: boolean;
  height: number;
  period: number;
  slope: number;
  incidence: number;
  tide: number;
}

// Visual surf response, separate from the forecast and safety model.
// On Phuket, accentuate the local breaking face of small incoming swells.
// The increment tapers to zero at both calm and storm settings.
export function surfHeight({height,period,slope,phuket}:WaveSetup){
  if(!phuket)return height;
  const lift=.20+.38*smooth(4,12,period)+.09*smooth(.031,.09,slope);
  return height+lift*smooth(.06,.61,height)*(1-smooth(.9,3.0,height));
}

export function forecastSetup(beach: BeachProfile, f: BeachHourForecast): WaveSetup {
  return {
    tsunami: f.tsunami === true,
    terrace: beach.id === 'nai-harn',
    phuket: beach.region === 'phuket',
    height: f.p50M,
    period: f.effectivePeriodS,
    incidence: clamp(angle((f.effectiveDirectionDeg - beach.facingDeg) * RAD), -1.18, 1.18),
    slope: beach.tanBeta,
    tide: f.tide.heightM - TIDE_STATIONS[beach.tideStationId].meanLevelM,
  };
}

/**
 * Cached eikonal for a cross-shore transect. Conserve tangential wave number
 * (Snell), integrate the remaining normal component (WKB). The time phase is
 * accumulated separately, so a period edit cannot multiply elapsed page time.
 * Table: radians, normal wave number, amplitude in metres, depth in metres.
 */
export class WaveTrain {
  readonly table = new Float32Array(samples * 4);
  omega = 0;
  alongK = 0;
  line = 0;
  breaker = 0;
  depthAtBreak = 0;
  breakTime = 0;
  peelSpeed = 0;
  fallTime = 0;
  runHeight = 0;
  runReach = 0;
  entrySpeed = 0;
  sourceHeight = 0;
  period = 0;
  height = 0;
  slope = 0;
  tide = 0;
  incidence = 0;
  face = 0;
  terrace = false;
  tsunami = false;

  constructor(options: WaveSetup) { this.reset(options); }

  reset(options: WaveSetup) {
    const {period,slope,tide,incidence,terrace=false}=options;
    const height=surfHeight(options);
    this.sourceHeight=options.height;
    this.tsunami=options.tsunami===true;
    this.terrace = terrace;
    this.height = height;
    this.slope = slope;
    this.tide = tide;
    this.incidence = incidence;
    this.period = propagationPeriod(height, period);
    this.omega = TAU / this.period;
    const k0 = this.omega * this.omega / G;
    this.alongK = k0 * Math.sin(incidence);
    this.line = waterline(tide, slope, terrace);
    this.face = bedElevation(this.line-.5,slope,terrace)-bedElevation(this.line+.5,slope,terrace);
    const bore = smooth(.04,.44,height)*(1-smooth(2.4,6,height));
    // Like the forecast solver, let a steep beach carry a taller face
    // before it overturns. Don't push the entire break offshore.
    const gamma = .78 + (options.phuket ? .22*clamp(slope/.1,0,1)*bore : 0);
    this.depthAtBreak = Math.max(.18, height/gamma);
    this.breaker = waterline(tide - this.depthAtBreak, slope, terrace) - this.line;
    // The roller brings extra water into the shallows. Its equivalent
    // head decays smoothly offshore. The derivative of the sum is
    // bounded below by .15, so wavelengths still shorten towards shore.
    const minDepth = Math.max(.22, (.77 + .53*bore) * this.depthAtBreak);
    const effective = (depth:number) => depth + minDepth*Math.max(0,1-depth/(2*minDepth))**1.7;
    const kBreak = solveWaveNumberWasm(this.omega, this.depthAtBreak);
    const headAtBreak=effective(this.depthAtBreak);
    const breakGroup=groupSpeed(solveWaveNumberWasm(this.omega,headAtBreak),headAtBreak,this.omega);
    // Convert the target significant height to carrier amplitude. The
    // modulated train, bound harmonics and aerated crest contribute to H1/3.
    // These are visual calibration factors, independent of forecast outputs.
    const carrier=.37+.057*smooth(2,6,height)+.026*smooth(6,14,height);
    let phi = 0, previous = 0;
    for (let i = 0; i < samples; i++) {
      const depth = Math.max(0, tide - bedElevation(this.line + i * spacing, slope, terrace));
      const postBreak = Math.min(1, depth / this.depthAtBreak);
      const effectiveDepth = effective(depth);
      const k = solveWaveNumberWasm(this.omega, effectiveDepth);
      const normalK = Math.sqrt(Math.max(.0000001, k * k - this.alongK * this.alongK));
      if (i) phi += (previous + normalK) * .5 * spacing;
      previous = normalK;
      const shoal = clamp(Math.sqrt(breakGroup / groupSpeed(k, effectiveDepth, this.omega)), .46, 1);
      // Progressive saturation on the shoal, then retain a moving roller
      // in waist-deep water until its depth limit takes over.
      const surf = 1-smooth(1.45,3.6,depth/this.depthAtBreak);
      const localHeight = this.sourceHeight + (height-this.sourceHeight)*surf;
      const a = localHeight * carrier * shoal * Math.pow(postBreak, .43);
      this.table[4 * i] = phi;
      this.table[4 * i + 1] = normalK;
      this.table[4 * i + 2] = Math.min(.34 / k, a);
      this.table[4 * i + 3] = depth;
    }
    this.breakTime=this.at(this.breaker)/this.omega;
    this.peelSpeed=clamp(this.omega/kBreak/Math.tan(.265+.31*Math.abs(this.incidence)),4.9,19.5);
    this.fallTime=clamp(Math.sqrt(2*height/G)*1.44,.38,1.92);
    // Swash scale derived from the Stockdon setup/swash terms. Local
    // height is a proxy for H0. Never interpret this as surveyed runup.
    const slopeEff=clamp(.44*this.face+.56*slope,.025,.14);
    const deepLength=G*this.period**2/TAU;
    const run2=1.1*Math.sqrt(height*deepLength)*(.35*slopeEff+.5*Math.sqrt(.563*slopeEff**2+.004));
    this.runHeight=Math.min(1.28*height,(.67+.12*bore)*run2);
    // Invert the continuous bed profile, including the terrace-to-face
    // transition. The tangent at the waterline can be much too shallow.
    this.runReach=Math.max(0,this.line-waterline(tide+this.runHeight,slope,terrace));
    this.entrySpeed=Math.min(1.24*this.omega/this.table[1], Math.sqrt(2*G*this.runHeight)*(1+.29*bore));
  }

  at(s: number, channel = 0): number {
    const p = clamp(s / spacing, 0, samples - 1);
    const i = Math.min(samples - 2, Math.floor(p));
    const k = i * 4 + channel;
    const v = this.table[k] + (p - i) * (this.table[k + 4] - this.table[k]);
    return channel ? v : v + (s - p * spacing) * this.table[k + 1];
  }

  /** Inverse lookup for map fronts, crest ribbons, spray and the cross section. */
  distanceAt(phase: number) {
    if (phase < 0) return phase / this.table[1];
    let lo = 0, hi = samples - 1;
    while (hi - lo > 1) {
      const mid = (hi + lo) >> 1;
      if (this.table[4 * mid] < phase) lo = mid;
      else hi = mid;
    }
    const a = this.table[4 * lo];
    return spacing * (lo + (phase - a) / (this.table[4 * hi] - a));
  }
}

function groupSpeed(k: number, depth: number, omega: number) {
  const kd = 2 * k * depth;
  return .5 * omega / k * (1 + (kd > 40 ? 0 : kd / Math.sinh(kd)));
}

export class WaveClock {
  radians = 0;
  seconds = 0;
  private now = -1;
  tick(timeMs: number, omega: number) {
    const dt = this.now < 0 ? 0 : Math.max(0, (timeMs - this.now) * .001);
    this.now = timeMs;
    this.radians = (this.radians + omega * dt) % (TAU * 256);
    this.seconds += dt;
    return dt;
  }
  suspend() { this.now = -1; }
}

// The same very low-frequency distortion is used on the GPU and by CPU crest
// sampling. It bends an entire front, without dividing it into little mounds.
export function frontOffset(x: number,t=0) {
  return .81*Math.sin(x*.019)+.317*Math.sin(x*.053+1.7+t*.072)
    +.106*Math.sin(x*.121-.115*t)+.035*Math.sin(x*.218+.16*t+.7);
}

// Along-crest interference. A long cross-sea lifts one part of a front while
// another passes without breaking. The shorter component shears the spilling edge.
export function crestGain(x:number,t:number) {
  return 1+.17*Math.sin(.083*x-.23*t+1.1)+.095*Math.cos(.151*x+.177*t)
    +.039*Math.sin(.255*x-.19*t+.6);
}

export function crestSlope(x:number,t:number) {
  return .01539*Math.cos(.019*x)+.016801*Math.cos(.053*x+1.7+t*.072)
    +.012826*Math.cos(.121*x-.115*t)+.00763*Math.cos(.218*x+.16*t+.7);
}

export function localPhase(train: WaveTrain, x: number, distance: number, clock: number, seconds=0) {
  return train.at(distance) + train.alongK * x + frontOffset(x,seconds) + clock;
}

export function residualPhase(seconds:number) {
  return .69*Math.sin(.117*seconds)+.43*Math.sin(.081*seconds+.4)-.16745;
}

// Reference profile for the cross section, boat buoyancy and numerical checks.
// The horizontal coordinate grows offshore, so a minus sign steepens the
// shoreward face. Bound harmonics raise the crest and flatten the trough.
export function boundProfile(phase:number,steepness:number) {
  const a=phase-.46*steepness*(1-Math.cos(phase));
  return Math.cos(a)+steepness*(.266*Math.cos(2*a)+.048*Math.cos(3*a));
}

// During overturning the face descends into the existing trough. Subtracting
// a localised hollow creates a second ridge on the landward side. Use a
// one-sided smooth minimum instead. See surfaceAt() for the GPU derivative.
export function breakingProfile(relative:number,shape:number,k:number,A:number,barrel:number){
  const f=boundProfile(relative,shape);
  if(barrel<=0||relative>=0)return f;
  const width=Math.max(.055,k*Math.max(.42,2.65*A));
  const q=clamp(-relative/width,0,1);
  const cap=1.41-1.83*q*q*(3-2*q)-.15*smooth(width,width+1.5,-relative);
  const mix=clamp(.5+(f-cap)/.16,0,1);
  return f+barrel*mix*(cap-f-.08*(1-mix));
}

export function shoalingGroup(train:WaveTrain,time:number,x:number,s:number) {
  const phase=train.at(s),depth=train.at(s,3);
  const localTime=time+phase/train.omega*(1.08+.82*smooth(1,23,depth));
  const storm=smooth(2.5,12,train.height);
  const large=smooth(2,6,train.height);
  const scale=setEnvelope(localTime,x);
  return (scale+(.96+.12*Math.cos(localTime*.067)-scale)*large)*(1+(crestGain(x,time)-1)*(1-storm));
}

// Inside the surf zone it is the moving bore that can rise well above
// still-water depth. Limit the negative trough at the bed separately.
// The head is continuous in travel phase, so the roller never moves to
// the next crest on a phase wrap. Match the GLSL in water.ts.
export function rollerProfile(height:number, group:number, depthRatio:number, phase:number, k:number, distance=0){
  const offset=phase/Math.max(.002,k)+.18*height;
  const span=Math.max(.42,height*.92);
  const width=offset<0?span*.78:span*2.35;
  // A long shallow terrace dissipates energy over distance. A cutoff based
  // on still depth alone made large bores vanish far from the waterline.
  const approach=smooth(0,2.4+height*.86,distance);
  const depthGate=smooth(0,.13,depthRatio);
  const weight=smooth(.08,.38,height*group)*Math.max(approach,depthGate)
    *(1-smooth(.52,1.08,depthRatio))*(1-smooth(1.38,2.91,Math.abs(phase)));
  const top=height*.83*Math.min(1.94,group)*Math.pow(Math.max(.01,depthRatio),.19);
  return weight*top*Math.exp(-((offset/width)**2));
}

export function surfaceDisplacement(train:WaveTrain,time:number,clock:number,x:number,s:number) {
  const group=shoalingGroup(train,time,x,s);
  const depth=train.at(s,3);
  const ratio=depth/train.depthAtBreak;
  const shape=clamp(.24+.66*smooth(.32,.96,group)*smooth(.08,.44,train.height*group)*(1-smooth(1.1,2.2,ratio))
    +.29*(1-smooth(.77,1.46,ratio/Math.max(.18,group))),0,1);
  const storm=smooth(2.5,12,train.height);
  const k=Math.hypot(train.at(s,1),train.alongK+crestSlope(x,time)*(1-storm));
  const A=Math.min(.337/k,train.at(s,2)*group,.555*depth+.04*Math.min(1,train.height));
  const phase=train.at(s);
  const relative=angle(phase+train.alongK*x+frontOffset(x,time)*(1-storm)+clock);
  const age=breakProgress(train,x,time,phase-relative,group,depth);
  const barrel=smooth(-1.35,-.12,age)*(1-smooth(1.08,2.54,age))*smooth(.16,.56,ratio)*smooth(.21,.88,train.height)
    *(1-smooth(1.04,1.58,ratio/Math.max(.31,group)));
  const surface=A*breakingProfile(relative,shape,train.at(s,1),A,barrel);
  const roller=rollerProfile(train.height,group,ratio,relative,train.at(s,1),s);
  return surface+Math.max(0,roller-Math.max(0,surface));
}

// Lateral delay is the intersection of the crest with a curved breaking
// contour. Its local time gradient is bounded by the inverse peel speed.
// The incident direction biases which shoulder breaks first. Each approaching
// crest has its own arrival time at the mean breaking contour.
export function peelDelay(train:WaveTrain,x:number,eventTime:number) {
  const duration=Math.max(.001,Math.min(2.85,.56*train.breakTime));
  const speed=train.peelSpeed;
  const a=.132*eventTime+train.incidence*1.7;
  return duration*(.83*Math.sin(x/(speed*duration)+a)+.17*Math.sin(.109*x-.072*eventTime));
}
export function breakProgress(train:WaveTrain,x:number,time:number,phase:number,group:number,depth:number) {
  const since=train.breakTime-phase/train.omega;
  const delay=peelDelay(train,x,time-since);
  const threshold=(1-group)*Math.min(train.breakTime*.88,4.3);
  const elapsed=(since-delay-threshold)/train.fallTime;
  const depthStage=(1.11-depth/(train.depthAtBreak*Math.max(.27,group)))*3.54;
  return clamp(elapsed,depthStage-.95,depthStage+.83);
}

// The along-beach time origin of the incoming train is the offshore plane,
// not a common zero phase at every point of the beach. A protruding cape is
// reached before the inner bay. Use the same offset for rendering and riders.
export function arrivalOffset(train:WaveTrain,z:number,d:number) {
  const k=Math.min(.14,1.35*train.omega**2/G);
  const local=clamp(-z-d,-192,192);
  const blend=1-smooth(78,395,d);
  return k*local*blend*(1-smooth(2.5,12,train.height));
}
