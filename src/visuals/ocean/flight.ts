import type { CameraMode } from '../../types/waves';
import type { Coast } from './coast';
import { changeFrame } from './sectors';
import { sectionSpan } from './section';
import { surgeHead, surgeRise } from './inundation';
import { approach, portal, type Pose } from './portal';
import { angle, arrivalOffset, clamp, RAD, smooth, surfaceDisplacement, type WaveTrain } from './waveTrain';

export const viewpoints=[
  ['surf','У гребня'],['bottom','Дно сверху'],['wash','Накат на песок'],
  ['waterline','На уровне воды'],['face','Перед волной'],['offshore','В открытом море'],['yacht','У яхты'],['inlet','Протока'],['hotel','Отель на склоне'],['hill','Смотровая у ветряка'],['temple','Храм у озера'],
] as const;
export type Viewpoint=typeof viewpoints[number][0];
export const isViewpoint=(value:string|null):value is Viewpoint=>viewpoints.some(([id])=>id===value);

export interface Stick {
  right: number;
  forward: number;
  up: number;
}
const keys = new Set(['KeyW','KeyA','KeyS','KeyD','KeyQ','KeyE','ShiftRight','ShiftLeft',
  'ArrowLeft','ArrowUp','ArrowDown','ArrowRight','PageUp','PageDown','KeyR']);

function editable(el: EventTarget | null) {
  return el instanceof HTMLElement && (el.isContentEditable || /INPUT|TEXTAREA|SELECT/.test(el.tagName));
}

/** Camera coordinates are metres. Orbit, translation and free-flight all share
 * the same pose. The real ground field is also used for picking and clearance. */
export class Pilot {
  readonly pose: Pose;
  private target: Pose;
  readonly stick: Stick = { right:0, forward:0, up:0 };
  private held = new Set<string>();
  private points = new Map<number, [number,number]>();
  private controller = new AbortController();
  private vRight = 0;
  private vForward = 0;
  private vUp = 0;
  private guided = true;
  private manualFlight = false;
  private flight: { from: Pose; to: Pose; start: number; duration: number } | null = null;
  private mode: CameraMode;
  enabled = true;
  private departure = 0;
  private viewpoint=new URLSearchParams(location.search).get('view');
  waveTime=0;
  waveAngle=0;
  inverted=false;
  get free(){return this.manualFlight&&!this.guided&&this.flight===null;}
  get tracked(){return this.guided?this.viewpoint:null;}
  lookAt(place:Viewpoint) {
    this.stopInput();
    this.mode='fly';this.manualFlight=true;this.guided=true;
    this.viewpoint=place;
    const dest=this.preset('fly');
    this.travel(dest,Math.min(1900,760+Math.hypot(dest.x-this.pose.x,dest.z-this.pose.z)*1.6));
  }
  sunsetHeading=0;
  sunsetAmount=0;

  constructor(private canvas: HTMLCanvasElement, public coast: Coast, public train: WaveTrain, mode: CameraMode,
    private onFly: () => void, private onExit: () => void, private onHome: () => void) {
    try{this.inverted=localStorage.getItem('waveorbis:invert')==='true';}catch{ /* private browsing */ }
    this.mode = mode;
    this.manualFlight=mode==='fly';
    this.pose = this.preset(mode);
    this.target = {...this.pose};
    this.bind();
  }

  private preset(mode: CameraMode): Pose {
    const { height:h, tide, line, breaker } = this.train;
    const portrait = this.canvas.clientWidth < this.canvas.clientHeight * .95;
    const impact = smooth(2.5, 14, h);
    const focus = breaker;
    const offset = Math.min(26, line);
    const nai=this.coast.beach.id==='nai-harn';
    const side = nai ? -1 : 1;
    if(mode==='fly'){
      if(h>=4 && ['face','surf','waterline'].includes(this.viewpoint??'')){
        const inset=(this.viewpoint==='waterline'?1.68:2.32)*h;
        return {x:h*2.45,y:tide+1.6+h*.48,z:-line-focus+inset,yaw:-46*RAD,pitch:6*RAD,fov:portrait?62:46};
      }
      if(this.viewpoint==='face'){
        const z=this.coast.shoreAt(10,line+Math.max(.5,focus*.82));
        return {x:18,y:tide+.67+.24*h,z:z+Math.min(3,focus*.24),yaw:-55*RAD,pitch:2*RAD,fov:portrait?56:40};
      }
      if(this.viewpoint==='offshore')return {x:8,y:tide+3.1+h*.85,z:-176,yaw:12*RAD,pitch:11*RAD,fov:57};
      if(nai && this.viewpoint==='yacht')return {x:-13,y:tide+4.9,z:-215,yaw:-19*RAD,pitch:-5*RAD,fov:portrait?63:48};
      if(this.viewpoint==='bottom')return {x:23,y:26+tide,z:-line-13,yaw:-90*RAD,pitch:82*RAD,fov:57};
      if(nai && this.viewpoint==='hotel')return {x:portrait?270:340,y:40,z:-160,yaw:88*RAD,pitch:9*RAD,fov:portrait?70:53};
      if(nai && this.viewpoint==='inlet')return {x:-185,y:64,z:-55,yaw:-151*RAD,pitch:36*RAD,fov:59};
      if(this.viewpoint==='waterline'){
        const x=8;
        const z=this.coast.shoreAt(x,line+Math.max(1.7,focus*.91));
        return {x:x-5.7,y:tide+.72+h*.17,z:z+1.79,yaw:66*RAD,pitch:2*RAD,fov:57};
      }
      if(this.viewpoint==='wash')return {x:0,y:tide+1.93,z:-line+3.45,yaw:-74*RAD,pitch:16*RAD,fov:57};
      if(nai && this.viewpoint==='temple')return {x:-43,y:48,z:111,yaw:133*RAD,pitch:24*RAD,fov:55};
      if(nai && this.viewpoint==='hill')return {x:-639,y:176,z:-276,yaw:109*RAD,pitch:21*RAD,fov:61};
      if(this.viewpoint==='surf'){
        const x=22,z=this.coast.shoreAt(x,line+focus*.85);
        return {x:x-10,y:tide+2.15+h*.69,z:z+Math.min(7,focus*.56),yaw:63*RAD,pitch:10*RAD,fov:55};
      }
    }
    if (mode === 'bay') {
      const yaw=156*RAD, pitch=(portrait ? 63:54)*RAD;
      const altitude=portrait?1170:615;
      const range=altitude/Math.tan(pitch);
      return {x:-Math.sin(yaw)*range,y:altitude,z:Math.cos(yaw)*range-42,
        yaw,pitch,fov:portrait?66:53};
    }
    if (mode === 'cross_section') {
      const length = sectionSpan(this.train);
      return { x: length * (portrait ? 2.72 : .85), y: tide + length * .068 + .2,
        z: -line - length * .39, yaw: -Math.PI/2, pitch: portrait?.11:.14, fov: 43 };
    }
    if(this.train.tsunami && mode==='aerial'){
      // Frame the waterline and the back of the beach in the same shot.
      // The usual storm camera aims at a break hundreds of metres offshore.
      return portrait
        ? {x:-78,y:156,z:-115,yaw:154*RAD,pitch:52*RAD,fov:66}
        : {x:-169,y:141,z:-53,yaw:120*RAD,pitch:38*RAD,fov:53};
    }
    if(this.train.tsunami && mode==='shore'){
      const x=-side*36;
      return {x,y:tide+2.6,z:this.coast.shoreAt(x,line)-4,
        yaw:side*(portrait?101:98)*RAD,pitch:18*RAD,fov:portrait?69:58};
    }
    // Retain the beach in the foreground while including the setting sun.
    const blend=this.sunsetAmount*(1.-impact);
    const golden=this.sunsetHeading+side*(portrait?11:27)*RAD;
    if (mode === 'shore') {
      return { x:-side*30, y:tide+1.65,
        z:this.coast.shoreAt(-side*30,line)+2.4-impact*4, yaw:side*(portrait ? 64:48)*RAD*(1-blend)+golden*blend,
        pitch:((portrait ? 11 : 8)-impact*8)*RAD, fov:portrait ? 65:52 };
    }
    // A small cove can end well before the usual 107 m camera offset.
    // Keep an unobstructed view along the beach, even between rocky lobes.
    const desired=portrait?98:107;
    let eye=desired;
    for(let i=8;i<=desired;i+=4){
      const cross=this.coast.sample(-side*i,-12-offset);
      if(cross<2.4){eye=Math.max(0,i-12);break}
    }
    const surfFocus=smooth(.25,.68,h)*(1-smooth(6,14,h));
    const aim=clamp(.76*focus-6,.15,137);
    const lineup=smooth(.22,.67,h)*(1-smooth(3.1,6,h))*(1-blend);
    const heading=eye<60?(portrait?107:101):nai?(portrait?94:73):(portrait?92:80);
    // A tall swell breaks hundreds of metres offshore. Frame the
    // breaking contour itself, with the eye looking across its face.
    const giant=smooth(2.5,5.5,h);
    const nearX=Math.min(eye,desired+(20+Math.min(focus*.26,12)-desired)*lineup);
    const nearZ=-offset-(1.-blend)*(((nai?(portrait?12:8.5):(portrait ? 9 : 14))+Math.min(32,focus)*.22)*(1.-surfFocus)
        +surfFocus*aim)+blend*(portrait?4.7:6.8);
    const nearY=(portrait ? 16.4:15)-blend*6-6.1*surfFocus-6.78*lineup+Math.max(0,h-.84)*1.21;
    return {
      x:-side*(nearX*(1-giant)+(23+h*2.6)*giant),
      y:tide+nearY*(1-giant)+(2.4+h*.35)*giant,
      z:nearZ*(1-giant)+(-line-focus+Math.min(focus*.63,10+h*2.45))*giant,
      yaw:side*((heading+3*surfFocus)*(1-giant)+53*giant)*RAD*(1-blend)+golden*blend,
      pitch: ((portrait ? 21 : 13.5)-4.2*lineup-giant*(portrait?13:5.5)-7*blend)*RAD,
      fov: (portrait ? 65 : 53)-giant*9-6*lineup,
    };
  }

  /** Transfer the eye, inertia and captured touches to an overlapping frame.
   * Pitch, true heading and altitude survive changes of coastline normal. */
  continueFlight(other:Pilot){
    this.mode='fly';this.manualFlight=true;this.guided=false;
    this.flight=null;
    this.inverted=other.inverted;
    Object.assign(this.pose,changeFrame(other.pose,other.coast.beach,this.coast.beach));
    this.target=changeFrame(other.target,other.coast.beach,this.coast.beach);
    this.held=new Set(other.held);
    this.points=new Map(other.points);
    this.vRight=other.vRight;this.vForward=other.vForward;this.vUp=other.vUp;
    Object.assign(this.stick,other.stick);
    this.departure=other.departure;
  }

  private stopInput() {
    this.held.clear();
    this.points.clear();
    this.stick.right=this.stick.forward=this.stick.up=0;
    this.vRight=this.vForward=this.vUp=0;
  }
  dispose() {
    this.stopInput();
    this.controller.abort();
  }
  suspend() { this.stopInput(); this.enabled=false; }

  select(mode: CameraMode, instant = false) {
    if (mode === 'fly' && this.mode !== 'cross_section' && !instant) {
      this.beginFly();
      return;
    }
    this.mode=mode;
    this.guided=true;
    this.manualFlight=mode==='fly';
    this.stopInput();
    this.travel(this.preset(mode),instant ? 0 : this.pose.y>450 || mode==='bay' ? 1410 : 870);
  }

  private travel(to: Pose, duration: number) {
    this.target={...to};
    this.flight=null;
    if (!duration || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      Object.assign(this.pose,to);
    } else {
      this.flight={from:{...this.pose},to,start:performance.now(),duration};
    }
  }

  toMap(duration: number) {
    this.stopInput();
    this.guided=false;
    this.travel(portal(this.coast.beach,this.canvas.clientHeight).eye,duration);
  }

  fromMap(mode: CameraMode, duration: number) {
    this.mode=mode;
    this.guided=true;
    this.manualFlight=mode==='fly';
    this.travel(this.preset(mode),duration);
  }

  private release() {
    if (this.flight) {
      this.flight=null;
      this.target={...this.pose};
    }
    this.guided=false;
  }
  private beginFly() {
    this.release();
    if (!this.manualFlight) {
      this.manualFlight=true;
      this.mode='fly';
      this.onFly();
    }
  }

  private bind() {
    const {canvas}=this;
    const events={signal:this.controller.signal};
    canvas.addEventListener('contextmenu',e=>e.preventDefault(),events);
    canvas.addEventListener('pointerdown',e=>{
      if(!this.enabled || this.mode==='cross_section')return;
      canvas.setPointerCapture(e.pointerId);
      this.points.set(e.pointerId,[e.clientX,e.clientY]);
      canvas.focus({preventScroll:true});
    },events);
    const end=(e:PointerEvent)=>this.points.delete(e.pointerId);
    canvas.addEventListener('lostpointercapture',end,events);
    canvas.addEventListener('pointerup',end,events);
    canvas.addEventListener('pointercancel',end,events);
    canvas.addEventListener('pointermove',e=>{
      const prev=this.points.get(e.pointerId);
      if(!prev || !this.enabled)return;
      const dx=e.clientX-prev[0], dy=e.clientY-prev[1];
      if (!dx&&!dy) return;
      const peer=this.points.size===2
        ? [...this.points.entries()].find(([k])=>k!==e.pointerId)?.[1] : undefined;
      if(peer){
        const prevDist=Math.hypot(peer[0]-prev[0],peer[1]-prev[1]);
        const nextDist=Math.hypot(peer[0]-e.clientX,peer[1]-e.clientY);
        if(nextDist>8 && prevDist>8)this.zoom(prevDist/nextDist);
        this.pan(dx*.5,dy*.5);
      } else if(e.buttons===2||e.buttons===4||e.shiftKey){
        this.pan(dx,dy);
      } else {
        this.release();
        const scale=(e.pointerType==='touch'? 3.2: 2.45)/Math.min(860,canvas.clientHeight);
        const t=this.target;
        const oldPitch=t.pitch, oldYaw=t.yaw;
        const orbital=!this.manualFlight&&this.mode!=='shore';
        const radius=clamp((t.y - this.train.tide) / Math.max(.04,Math.tan(oldPitch)),.08,1600);
        // Free-look follows the mouse: right increases compass heading
        // and up raises the gaze. Touch drags and orbit grab the scenery.
        const freeLook=this.manualFlight&&e.pointerType!=='touch';
        const direction=(freeLook?1:-1)*(this.inverted?-1:1);
        t.yaw+=dx*scale*direction;
        t.pitch=clamp(t.pitch+dy*scale*direction,(orbital ? 2 : -85)*RAD,89.8*RAD);
        if(orbital){
          const newRadius = Math.cos(t.pitch)*radius/Math.max(.003,Math.cos(oldPitch));
          t.x+=Math.sin(oldYaw)*radius-Math.sin(t.yaw)*newRadius;
          t.z+=Math.cos(t.yaw)*newRadius-Math.cos(oldYaw)*radius;
          t.y+=newRadius*Math.tan(t.pitch)-radius*Math.tan(oldPitch);
        }
      }
      prev[0]=e.clientX;
      prev[1]=e.clientY;
    },events);

    canvas.addEventListener('wheel',e=>{
      if(!this.enabled || this.mode==='cross_section')return;
      e.preventDefault();
      const delta=e.deltaY*(e.deltaMode===1 ? 16 : 1);
      this.zoom(Math.exp(clamp(delta*(e.ctrlKey?.009:.0026),-.55,.55)));
    },{...events,passive:false});

    canvas.addEventListener('dblclick',e=>{
      if(!this.enabled||this.mode==='cross_section')return;
      this.beginFly();
      const p=this.pose, rect=canvas.getBoundingClientRect();
      const spread=2*Math.tan(p.fov*RAD/2);
      const rx=((e.clientX-rect.left)-rect.width/2)*spread/rect.height;
      const ry=((e.clientY-rect.top)-rect.height/2)*spread/rect.height;
      const horiz=Math.cos(p.pitch)-ry*Math.sin(p.pitch);
      const down=Math.sin(p.pitch)+ry*Math.cos(p.pitch);
      const vx=Math.sin(p.yaw)*horiz+Math.cos(p.yaw)*rx;
      const vz=-Math.cos(p.yaw)*horiz+Math.sin(p.yaw)*rx;
      let s=0;
      while(s<2400 && p.y-down*s > this.floor(p.x+vx*s,p.z+vz*s)-1.2) s+=Math.max(1,s*.025);
      s=Math.min(s*.76,Math.max(90,p.y*3));
      const x=p.x+s*vx, z=p.z+s*vz;
      this.travel({...p,x,z,y:Math.max(this.floor(x,z)+3,p.y-down*s*.7)},750);
    },events);
    window.addEventListener('keydown',e=>{
      if(!this.enabled || !keys.has(e.code) || e.altKey || e.ctrlKey || e.metaKey || editable(e.target)
        || document.querySelector('[role=dialog]') || canvas.getBoundingClientRect().bottom<window.innerHeight*.32)return;
      if(e.code==='KeyR'){this.onHome();return;}
      if(e.code.startsWith('Shift')){this.held.add(e.code);return;}
      e.preventDefault();
      this.beginFly();
      this.held.add(e.code);
    },events);
    window.addEventListener('keyup',e=>this.held.delete(e.code),events);
    window.addEventListener('blur',()=>this.stopInput(),events);
    document.addEventListener('visibilitychange',()=>this.stopInput(),events);
  }

  private pan(dx: number,dy: number) {
    this.beginFly();
    const t=this.target;
    const metres=clamp(t.y,.5,1200)*1.7/Math.max(240,this.canvas.clientHeight);
    t.x+=(Math.sin(t.yaw)*dy-Math.cos(t.yaw)*dx)*metres;
    t.z-=(Math.cos(t.yaw)*dy+Math.sin(t.yaw)*dx)*metres;
  }

  private zoom(factor:number) {
    this.release();
    const t=this.target, terrain=Math.max(this.train.tide,this.coast.sample(t.x,t.z,1));
    const height=Math.max(1.7,t.y-terrain);
    const step=clamp(height*(factor-1), -height+.95, 360);
    const distance=step/Math.max(.6,Math.tan(t.pitch));
    t.x-=distance*Math.sin(t.yaw);
    t.z+=distance*Math.cos(t.yaw);
    t.y+=step;
    if(factor>1){
      t.pitch=Math.max(t.pitch,(18+smooth(20,800,height)*42)*RAD);
      if(t.y>1070 && performance.now()-this.departure>1800){
        this.departure=performance.now();
        this.onExit();
      }
    }
  }

  private floor(x:number,z:number){
    const bed=this.coast.sample(x,z,1);
    const d=this.coast.sample(x,z);
    const canopy=smooth(7,28,-d)*(1-this.coast.sample(x,z,2))*(1-this.coast.sample(x,z,3));
    const {tide,height,line}=this.train;
    const head=this.train.tsunami?surgeHead(this.train,this.waveAngle):0;
    const flood=head>0?tide+1.6+surgeRise(this.train,head,0,-d):tide;
    if((this.manualFlight||height>=2.5)&&d>line+.6){
      const storm=smooth(2.5,12,height);
      const bend=-z+.00018*Math.min(250000,x*x);
      const path=(1-storm)*(d+clamp(-z-d,-90,90)*smooth(80,415,d))+storm*bend;
      const water=tide+surfaceDisplacement(this.train,this.waveTime,this.waveAngle+arrivalOffset(this.train,z,d),x,path-line);
      const swash=1-smooth(0,4.2+Math.min(height,3)*2.5+storm*38,d-line);
      const surge=swash*Math.min(this.train.runHeight*1.48,this.train.face*this.train.period*.22*Math.sqrt(9.81*this.train.depthAtBreak));
      return Math.max(bed+.63,tide+.43,water+.47+.105*height,tide+surge+.94,flood);
    }
    return Math.max(bed+1.65+Math.max(0,canopy)*16,flood,
      tide+1.38+height*.36);
  }

  update(now:number,dt:number) {
    const t = this.target, p=this.pose;
    if(this.enabled && !this.flight && this.mode!=='cross_section'){
      const key=(a:string,b:string)=>this.held.has(a)||this.held.has(b)?1:0;
      const forward=key('KeyW','ArrowUp')-key('KeyS','ArrowDown')+this.stick.forward;
      const right=key('KeyD','ArrowRight')-key('KeyA','ArrowLeft')+this.stick.right;
      const up=key('KeyE','PageUp')-key('KeyQ','PageDown')+this.stick.up;
      const speed=(key('ShiftLeft','ShiftRight')?3.4:1)*clamp(7+Math.max(0,p.y-this.train.tide)*.56,7,180);
      const accel=1-Math.exp(-dt*12);
      this.vRight+=(speed*right-this.vRight)*accel;
      this.vForward+=(speed*forward-this.vForward)*accel;
      this.vUp+=(speed*up-this.vUp)*accel;
      if(forward||right||up)this.beginFly();
      t.x+=(Math.cos(t.yaw)*this.vRight+Math.sin(t.yaw)*this.vForward)*dt;
      t.z+=(Math.sin(t.yaw)*this.vRight-Math.cos(t.yaw)*this.vForward)*dt;
      t.y+=this.vUp*dt;
      if (t.y>1125 && up>0) this.onExit();
      if(this.guided)Object.assign(t,this.preset(this.mode));
    }
    t.x=clamp(t.x,-3200,3200);
    t.z=clamp(t.z,-3200,3200);
    if(this.mode==='cross_section'&&this.guided)Object.assign(t,this.preset(this.mode));
    if(this.mode!=='cross_section')t.y=clamp(t.y,this.floor(t.x,t.z),2400);
    if(this.flight){
      const f=this.flight;
      const k=smooth(0,1,(now-f.start)/f.duration);
      approach(f.from,f.to,k,p);
      if(k>=1)this.flight=null;
    } else {
      const k=1-Math.exp(-dt*13);
      p.x+=(t.x-p.x)*k;p.y+=(t.y-p.y)*k;p.z+=(t.z-p.z)*k;
      p.yaw+=angle(t.yaw-p.yaw)*k;
      p.pitch+=(t.pitch-p.pitch)*k;
      p.fov+=(t.fov-p.fov)*k;
    }
    if(this.mode!=='cross_section')p.y=Math.max(p.y,this.floor(p.x,p.z));
    return p;
  }
}
