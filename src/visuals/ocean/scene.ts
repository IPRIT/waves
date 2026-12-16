import * as THREE from 'three';
import type { StrandHistory } from './strand';
import type { BeachHourForecast, BeachProfile, CameraMode, PerformanceTelemetry, QualityTier } from '../../types/waves';
import { AdaptivePerformanceGovernor, detectDeviceProfile, type QualityRenderConfig } from '../performanceGovernor';
import { loadCoast, type Coast } from './coast';
import { type Pose } from './portal';
import { Pilot } from './flight';
import { coastTexture, landscape, roadMask } from './land';
import { lighting, skyDome, type Uniforms } from './sky';
import { getSites, getSurfaces, localAtlas, type LocalAtlas, satellite, satelliteSpec, type Sites } from './textures';
import { Section } from './section';
import { getVolume } from './atmosphere';
import { Breakers } from './breaking';
import { rain } from './rain';
import { streets } from './streets';
import { BeachLife } from './beachLife';
import { buildings, turbines } from './settlement';
import { rocks } from './rocks';
import { forest } from './forest';
import { SunShadows } from './shadow';
import { Shallows } from './shallows';
import { Suspension } from './suspension';
import { Swash } from './swash';
import { floodTexture, surgeHead, withdrawalStart } from './inundation';
import { angle, clamp, residualPhase, forecastSetup, RAD, smooth, TAU, WaveClock, WaveTrain, type WaveSetup } from './waveTrain';
import { gridMesh, phaseTexture, waterMesh, waterDepth } from './water';

interface Handlers {
  fly: () => void;
  exit: () => void;
  home: () => void;
  perf: (telemetry:PerformanceTelemetry)=>void;
}

function apply(camera:THREE.PerspectiveCamera, p:Pose, aspect:number) {
  const near=clamp(p.y*.013,.10,4.0);
  if (camera.fov!==p.fov||camera.aspect!==aspect||camera.near!==near) {
    camera.fov=p.fov;
    camera.aspect=aspect;
    camera.near=near;
    camera.updateProjectionMatrix();
  }
  camera.position.set(p.x,p.y,p.z);
  camera.rotation.set(-p.pitch,-p.yaw,0,'YXZ');
  camera.updateMatrixWorld();
}

export function shortWaveAmplitude(height:number,wind:number) {
  return Math.min(.14,.155*height,.018+.16*wind);
}

function dimensions(cfg:QualityRenderConfig) {
  return [2*Math.ceil(cfg.meshSegX/8),2*Math.ceil(cfg.meshSegZ/3)];
}

interface Scenery {
  u:Uniforms;
  roads:ReturnType<typeof roadMask>;
  terrain:THREE.DataTexture;
  grove:ReturnType<typeof forest>;
  boulders:ReturnType<typeof rocks>;
  streets:THREE.Group;
  buildings:ReturnType<typeof buildings>;
  ground:ReturnType<typeof landscape>;
}

const nextFrame=()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));

export class BeachScene {
  readonly scene=new THREE.Scene();
  readonly camera=new THREE.PerspectiveCamera(52,1,.1,32000);
  readonly pilot:Pilot;
  readonly clock=new WaveClock();
  readonly train:WaveTrain;
  readonly governor:AdaptivePerformanceGovernor;
  private u:Uniforms={};
  private light: ReturnType<typeof lighting>;
  private setup:WaveSetup;
  private desired:WaveSetup;
  private water:ReturnType<typeof waterMesh>;
  private ground:ReturnType<typeof landscape>;
  private swash: Swash;
  private sediment:Suspension;
  private flow?: Shallows;
  private turbine: ReturnType<typeof turbines>;
  private life:BeachLife;
  private grove:ReturnType<typeof forest>;
  private drops:ReturnType<typeof rain>;
  private breakers:Breakers;
  private section:Section;
  private shadow:SunShadows;
  private mirror:THREE.WebGLRenderTarget;
  private blank:THREE.DataTexture;
  private seabed:THREE.WebGLRenderTarget;
  private bedTime=-1e4;
  private bedEye=new THREE.Vector3();
  private look=new THREE.Vector3();
  private bedLook=new THREE.Vector3();
  private bottomCamera=new THREE.PerspectiveCamera(52,1,.1,8500);
  private reflected=new THREE.PerspectiveCamera(52,1,.1,8500);
  private lastReflection=-1000;
  private mirrorView=new THREE.Vector3();
  private screen={w:1,h:1};
  private last=0;
  private flood?:THREE.DataTexture;
  private atlas: THREE.Texture | null=null;
  private collected=false;
  private cameraMode:CameraMode;
  private quality:QualityTier;
  private shortPhase=0;
  private needWeatherUpdate=false;
  private updating=0;
  private disposed:THREE.Texture[]=[];
  private forecast:BeachHourForecast;
  station:BeachProfile;
  get sectionMeter(){return this.section.measure;}
  get beach(){ return this.coast.beach; }

  static async prepare(beach:BeachProfile,progressive=false) {
    return Promise.all([loadCoast(beach),getSites(beach.id),getSurfaces(progressive),localAtlas(beach),getVolume()] as const);
  }

  /** Prepare the heavy static draws during the overlap. Keep the old pilot
   * responding between batches; no second animation loop or WebGL context. */
  static async prepareFlight(renderer:THREE.WebGLRenderer,coast:Coast,sites:Sites,local:LocalAtlas,
    cancelled:()=>boolean):Promise<Scenery|undefined>{
    const profile=detectDeviceProfile(renderer.getContext());
    const u:Uniforms={uFacing:{value:coast.beach.facingDeg*RAD},uShade:{value:null}};
    await nextFrame();
    if(cancelled())return;
    const roads=roadMask(sites);
    await nextFrame();
    if(cancelled())return;
    const terrain=coastTexture(coast);
    const ground=landscape(coast,u);
    ground.geometry.computeBoundingSphere();
    await nextFrame();
    if(cancelled())return;
    const grove=forest(coast,u,roads.clear,profile.isMobile,local);
    await nextFrame();
    if(cancelled())return;
    const boulders=rocks(coast,u,sites[4]);
    await nextFrame();
    if(cancelled())return;
    const homes=buildings(coast,sites,u);
    await nextFrame();
    if(cancelled())return;
    const roads3d=streets(coast,sites,u);
    await nextFrame();
    if(cancelled())return;
    renderer.initTexture(roads.texture);
    await nextFrame();
    if(cancelled()){roads.texture.dispose();return;}
    renderer.initTexture(terrain);
    renderer.initTexture(grove.shadeMap);
    await nextFrame();
    if(cancelled()){
      roads.texture.dispose();terrain.dispose();grove.shadeMap.dispose();
      return;
    }
    return {roads,terrain,grove,streets:roads3d,buildings:homes,ground,boulders,u};
  }

  constructor(private renderer:THREE.WebGLRenderer,public readonly coast:Coast,sites:Sites,textures:Record<string,THREE.Texture>,local:LocalAtlas,volume:THREE.Data3DTexture,
    f:BeachHourForecast,mode:CameraMode,quality:QualityTier,private handlers:Handlers,stage?:Scenery) {
    const beach=this.beach;
    this.station=beach;
    if(stage)this.u=stage.u;
    this.forecast=f;
    this.cameraMode=mode;
    this.quality=quality;
    const profile=detectDeviceProfile(renderer.getContext());
    this.governor=new AdaptivePerformanceGovernor(profile,quality);
    this.setup=forecastSetup(beach,f);
    this.desired={...this.setup};
    this.train=new WaveTrain(this.setup);
    if(this.train.tsunami)this.clock.radians=withdrawalStart-residualPhase(0);
    this.pilot=new Pilot(renderer.domElement,coast,this.train,mode,handlers.fly,handlers.exit,handlers.home);
    this.light=lighting(beach,f);
    const photo=new THREE.CanvasTexture(local.canvas);
    this.disposed.push(photo);
    const roads=stage?.roads??roadMask(sites);
    const terrain=stage?.terrain??coastTexture(coast);
    const phase=phaseTexture(this.train);
    const blank=this.blank=new THREE.DataTexture(new Uint8Array([0,0,0,255]),1,1);
    blank.needsUpdate=true;
    this.disposed.push(roads.texture,terrain,phase,blank);
    const unit=profile.isMobile ? 416 : 704;
    this.mirror=new THREE.WebGLRenderTarget(unit,Math.floor(unit*.65),{
      minFilter:THREE.LinearMipmapLinearFilter,magFilter:THREE.LinearFilter,generateMipmaps:true,
    });
    this.seabed=new THREE.WebGLRenderTarget(Math.floor(unit*1.36),Math.round(unit*.96));
    const cg=beach.coastalGeometry;
    const vars: Record<string,unknown> = {
      ...textures,...this.light,uVolume:volume, uTerrain:terrain,uLocal:photo,uSpan:local.span,uRoad:roads.texture,uPhase:phase,uShade:blank,
      uAtlas:blank,uAtlasMix:0,uAtlasRect:satelliteSpec(beach).rect,uFacing:beach.facingDeg*RAD,
      uFlow:blank,uFlowGain:0,uHighWater:this.train.tide,uHighAge:0,uDrain:blank,uMirror:this.mirror.texture,uReflectedVP:new THREE.Matrix4(),uReflect:0,uBottomPass:this.seabed.texture,uBottomVP:new THREE.Matrix4(),uBottomActive:0,uImmersionPass:0,
      uFloodPath:blank,uSurgeHead:0,uTsunami:0,
      uAnchor:new THREE.Vector2(),uGridSize:new THREE.Vector2(...dimensions(this.governor.getConfig())),uCut:0,uTime:0,uClock:0,uShortPhase:0,uQuality:1,
      uLine:0,uH:0,uKx:0,uTide:0,uDb:1,uBreak:1,uRange:beach.tanBeta,uBackwash:0,
      uBreakTime:0,uPeelSpeed:1,uFallTime:1,uRunHeight:0,uRunReach:0,uEntrySpeed:0,
      uOmega:this.train.omega,uFace:this.train.face,uExtreme:0,uSecondary:0,uSecAngle:0,uChop:0,
      uNai:beach.id==='nai-harn'?1:0,uTurbidity:cg.waterTurbidity01,uSand:new THREE.Color(cg.sandColorHex).convertLinearToSRGB(),
    };
    for (const [k,v] of Object.entries(vars))this.u[k]={value:v};
    this.ground=stage?.ground??landscape(coast,this.u);
    this.syncTrain();
    this.shadow=new SunShadows(this.u,profile.isMobile);
    const grove=this.grove=stage?.grove??forest(coast,this.u,roads.clear,profile.isMobile,local);
    this.u.uShade.value=grove.shadeMap;
    this.turbine=turbines(coast,sites,this.u);
    this.drops=rain(this.u,profile.isMobile);
    this.scene.add(this.drops);
    this.life=new BeachLife(coast,this.u,roads.clear);
    this.camera.layers.enable(4);
    const stone=stage?.boulders??rocks(coast,this.u,sites[4]);
    this.u.uScalePx={value:1};
    this.u.uImpacts={value:Array.from({length:12},(_,i)=>{
      const rock=stone.collision[i];
      return rock ? new THREE.Vector4(rock.x,rock.z,rock.radius,coast.sample(rock.x,rock.z)) : new THREE.Vector4(0,0,-1,0);
    })};
    this.section=new Section(this.u,coast);
    this.scene.add(this.section.group);
    this.breakers=new Breakers(this.u,coast,stone.collision,profile.isMobile);
    this.scene.add(this.breakers.group,grove.group,stage?.streets??streets(coast,sites,this.u),stage?.buildings??buildings(coast,sites,this.u),this.turbine.group,this.life.group,stone.group);
    this.disposed.push(grove.shadeMap);
    if(renderer.extensions.has('EXT_color_buffer_float'))this.flow=new Shallows(this.u,profile.isMobile);
    this.swash=new Swash(this.u,profile.isMobile);
    this.sediment=new Suspension(this.u,profile.isMobile);
    const sky=skyDome(this.u);
    sky.layers.set(1);
    this.camera.layers.enable(1);
    this.camera.layers.enable(2);
    // The sediment floor is sampled analytically along the refracted ray.
    // Only solid submerged objects need a second projection. Projecting
    // land here would make the foreground change colour at the viewport edge.
    stone.group.traverse(o=>o.layers.enable(3));
    this.scene.add(sky,this.ground);
    const [nx,nz]=dimensions(this.governor.getConfig());
    this.water=waterMesh(this.u,nx,nz);
    this.water.layers.set(2);
    this.depthMask=waterDepth(this.u,this.water.geometry);
    this.scene.add(this.water,this.depthMask);
    this.resize();
    if(!beach.id.startsWith('pk'))void satellite(beach).then(canvas=>{
      if(!canvas||this.collected)return;
      this.atlas=new THREE.CanvasTexture(canvas);
      this.atlas.anisotropy=4;
      this.u.uAtlas.value=this.atlas;
    });
  }

  continueFlight(previous:BeachScene){
    this.pilot.continueFlight(previous.pilot);
    this.clock.seconds=previous.clock.seconds;
    this.clock.radians=previous.clock.radians;
    this.shortPhase=previous.shortPhase;
  }

  private syncTrain() {
    const train=this.train, u=this.u, f=this.forecast;
    if(train.tsunami&&!this.flood){
      this.flood=floodTexture(this.coast);
      u.uFloodPath.value=this.flood;
    }else if(!train.tsunami&&this.flood){
      u.uFloodPath.value=this.blank;
      this.flood.dispose();
      this.flood=undefined;
    }
    u.uTsunami.value=train.tsunami?1:0;
    this.ground.geometry.setDrawRange(0,train.tsunami?Infinity:this.coast.geometry!.shoreCount);
    u.uPhase.value.needsUpdate=true;
    u.uH.value=train.height;
    u.uTide.value=train.tide;
    u.uKx.value=train.alongK;
    u.uLine.value=train.line;
    u.uBreak.value=train.breaker;
    u.uDb.value=train.depthAtBreak;
    u.uBreakTime.value=train.breakTime;
    u.uPeelSpeed.value=train.peelSpeed;
    u.uFallTime.value=train.fallTime;
    u.uRunHeight.value=train.runHeight;
    u.uRunReach.value=train.runReach;
    u.uEntrySpeed.value=train.entrySpeed;
    u.uOmega.value=train.omega;
    u.uFace.value=train.face;
    u.uExtreme.value=smooth(2,6,train.height);
    u.uBackwash.value=clamp(.24+train.face*3.4,.28,1);
    const secondary=f.raw.trackedSwell?.[1];
    const secondaryH=secondary?.heightM??f.raw.secondarySwellHeightM;
    const from=secondaryH>.04 ? (secondary?.dirDeg??f.raw.secondarySwellDirectionDeg) : f.raw.windWaveDirectionDeg;
    const dir=clamp(angle((from-this.beach.facingDeg)*RAD),-1.22,1.22);
    u.uSecAngle.value=Math.sin(dir)*(train.omega*1.36)**2/9.81;
    u.uSecondary.value=Math.min(train.height*.4,Math.hypot(secondaryH,.38*f.raw.windWaveHeightM));
  }

  strand(history:StrandHistory) {
    this.u.uHighWater.value=history.elevation;
    this.u.uHighAge.value=history.age;
  }

  forecastChanged(f:BeachHourForecast) {
    if(this.forecast===f)return;
    if(f.tsunami&&!this.forecast.tsunami){
      this.clock.radians=withdrawalStart-residualPhase(this.clock.seconds);
    }
    this.forecast=f;
    this.swash.reset();this.sediment.reset();
    this.desired=forecastSetup(this.beach,f);
    this.setup.tsunami=this.desired.tsunami;
    this.needWeatherUpdate=true;
    this.light=lighting(this.beach,f);

  }

  select(mode:CameraMode,instant=false) {
    this.cameraMode=mode;
    this.pilot.select(mode,instant);
  }

  resize() {
    const canvas=this.renderer.domElement;
    const w=Math.max(1,canvas.clientWidth),h=Math.max(1,canvas.clientHeight);
    this.governor.setViewport(w,h);
    const dpr=this.governor.getEffectiveDpr();
    this.screen={w,h};
    this.renderer.setDrawingBufferSize(w,h,dpr);
    this.depthMask.visible=w*h*dpr*dpr>1700000;
  }
  private depthMask:ReturnType<typeof waterDepth>;

  private retune() {
    const [nx,nz]=dimensions(this.governor.getConfig());
    const grid=this.u.uGridSize.value;
    if(grid.x!==nx||grid.y!==nz){
      grid.set(nx,nz);
      const geometry=this.water.geometry;
      this.depthMask.geometry=this.water.geometry=gridMesh(nx,nz);
      geometry.dispose();
    }
    this.resize();
  }

  setQuality(quality: QualityTier) {
    if(quality===this.quality)return;
    this.quality=quality;
    if(this.governor.setMode(quality).tierChanged)this.retune();
  }

  private updateWeather(dt:number) {
    if(!this.needWeatherUpdate)return;
    const amount=1-Math.exp(-dt*5);
    let delta=0;
    for(const [key,value] of Object.entries(this.light)){
      const uniform=this.u[key];
      if(typeof value==='number'){
        delta+=Math.abs(uniform.value-value);
        uniform.value+=(value-uniform.value)*amount;
      } else {
        const vec=uniform.value as THREE.Vector3;
        delta+=vec.distanceTo(value);
        vec.lerp(value,amount);
      }
    }
    this.updating+=dt;
    if(this.updating<1/31)return;
    const step=1-Math.exp(-this.updating*5);
    this.updating=0;
    for(const key of ['tide','height','period','incidence'] as const){
      const diff=this.desired[key]-this.setup[key];
      delta+=Math.abs(diff);
      this.setup[key]+=step*diff;
    }
    if(delta<.003){
      Object.assign(this.setup,this.desired);
      this.needWeatherUpdate=false;
    }
    this.train.reset(this.setup);
    this.syncTrain();
  }

  suspend(){
    this.last=0;
    this.clock.suspend();
    this.pilot.suspend();
  }
  draw(ms:number) {
    const realDelta=this.last ? ms-this.last:0;
    this.last=ms;
    const dt=Math.min(.09,realDelta*.001);
    const result=this.governor.recordFrame(realDelta);
    if(result.tierChanged)this.retune();
    if(result.telemetry){
      this.handlers.perf({...result.telemetry,meshSegments:this.water.geometry.index!.count/6});
    }
    this.updateWeather(dt);
    this.clock.tick(ms,this.train.omega);
    this.shortPhase=(this.shortPhase+realDelta*.001*this.train.omega*1.36)%TAU;
    const sun=this.u.uSun.value;
    this.pilot.sunsetHeading=Math.atan2(sun.x,-sun.z);
    const glow=this.u.uGold.value*(1-smooth(.4,.99,Math.abs(this.pilot.sunsetHeading)));
    this.pilot.sunsetAmount=glow;
    this.pilot.waveAngle=this.clock.radians+residualPhase(this.clock.seconds);
    this.pilot.waveTime=this.clock.seconds;
    const p=this.pilot.update(ms,dt);
    const {w,h}=this.screen;
    const u=this.u;
    u.uTime.value=this.clock.seconds;
    u.uClock.value=this.clock.radians+residualPhase(this.clock.seconds);
    u.uSurgeHead.value=surgeHead(this.train,u.uClock.value);
    u.uShortPhase.value=this.shortPhase;
    u.uCut.value=this.cameraMode==='cross_section'?1:0;
    u.uQuality.value=result.config.causticsEnabled?1:0;
    u.uChop.value=shortWaveAmplitude(this.train.height,u.uWind.value);
    u.uAnchor.value.set(p.x,p.z);
    if(this.atlas)u.uAtlasMix.value=Math.min(1,u.uAtlasMix.value+dt*1.5);
    apply(this.camera,p,w/h);
    this.turbine.step(dt);
    this.grove.update(this.camera.position,this.renderer);
    this.life.update(this.train,u.uDay.value,u.uTime.value);
    this.drops.visible=u.uRain.value>.012 && p.y<230 && !u.uCut.value;
    this.u.uScalePx.value=h*this.governor.getEffectiveDpr()/(2*Math.tan(p.fov*RAD*.5));
    this.section.update(this.train);
    this.breakers.update(this.train,this.camera,dt,result.config.particleCount);
    this.shadow.update(this.renderer,this.scene,this.camera,ms);
    this.flow?.update(this.renderer,dt,p.y<228&&Math.abs(p.x)<420&&Math.abs(p.z)<360&&u.uCut.value<.5&&result.config.tier!=='eco');
    if(p.y<280)this.swash.update(this.renderer,dt);
    if(p.y<820)this.sediment.step(this.renderer,dt);
    const reflect=this.quality!=='eco' && p.y<195 && u.uCut.value===0;
    // Both passes are sampled through the exact matrix they were rendered
    // with. Overscan keeps world-space projections valid during a turn.
    // Refresh for parallax, not for every tiny change in heading.
    const change=Math.abs(this.reflected.rotation.y+p.yaw)+Math.abs(this.reflected.rotation.x-p.pitch);
    const moving=change>.09 || this.mirrorView.distanceToSquared(this.camera.position)>.32 ||
      Math.abs(this.reflected.fov-p.fov)>15;
    const redrawMirror=reflect && (moving || ms-this.lastReflection>(result.config.tier==='ultra'?84:125));
    if(redrawMirror){
      this.mirrorView.copy(this.camera.position);
      const wide=2*Math.atan(Math.tan(.5*p.fov*RAD)*1.17)/RAD;
      apply(this.reflected,{...p, fov:wide,y:2*this.train.tide-p.y,pitch:-p.pitch},w/h);
      u.uReflectedVP.value.multiplyMatrices(this.reflected.projectionMatrix,this.reflected.matrixWorldInverse);
      // Wet sand samples this target only in the main view. Clear the
      // binding for the reflected pass to avoid a WebGL feedback loop.
      u.uMirror.value=this.blank;
      u.uImmersionPass.value=-1;
      this.renderer.setRenderTarget(this.mirror);
      this.renderer.render(this.scene,this.reflected);
      this.renderer.setRenderTarget(null);
      u.uImmersionPass.value=0;
      u.uMirror.value=this.mirror.texture;
      this.lastReflection=ms;
    }
    u.uReflect.value=reflect ? 1-smooth(100,195,p.y):0;
    this.camera.getWorldDirection(this.look);
    u.uBottomActive.value=result.config.tier!=='eco'&&u.uCut.value===0?1-smooth(88,145,p.y):0;
    // Do not schedule both auxiliary views on the same frame during a
    // normal pan. A teleport still refreshes both buffers immediately.
    const bottomMotion=this.bedEye.distanceToSquared(this.camera.position);
    const bottomTurn=this.bedLook.distanceToSquared(this.look);
    const urgent=bottomMotion>1.8 || bottomTurn>.044 || ms-this.bedTime>160;
    const due=ms-this.bedTime>(p.y<9?42:80) || bottomMotion>.075 || bottomTurn>.011;
    if(u.uBottomActive.value && (urgent || (due && !redrawMirror))){
      this.bedEye.copy(this.camera.position);
      this.bedLook.copy(this.look);
      const wide=2*Math.atan(Math.tan(.5*p.fov*RAD)*1.48)/RAD;
      apply(this.bottomCamera,{...p,fov:wide},w/h);
      u.uBottomVP.value.multiplyMatrices(this.bottomCamera.projectionMatrix,this.bottomCamera.matrixWorldInverse);
      this.bottomCamera.layers.set(3);
      u.uImmersionPass.value=1;
      this.renderer.setRenderTarget(this.seabed);
      this.renderer.render(this.scene,this.bottomCamera);
      this.renderer.setRenderTarget(null);
      u.uImmersionPass.value=0;
      this.bedTime=ms;
    }
    this.renderer.render(this.scene,this.camera);
  }
  dispose(){
    this.collected=true;
    this.flood?.dispose();
    this.pilot.dispose();
    this.atlas?.dispose();
    this.mirror.dispose();
    this.seabed.dispose();
    this.shadow.dispose();
    this.grove.dispose();
    this.flow?.dispose();
    this.swash.dispose();this.sediment.dispose();
    this.disposed.forEach(t=>t.dispose());
    this.scene.remove(this.depthMask);
    this.depthMask.material.dispose();
    this.scene.traverse(o=>{
      if(o instanceof THREE.Mesh||o instanceof THREE.Points||o instanceof THREE.Line){
        if(!o.geometry.userData.shared)o.geometry.dispose();
        const materials=Array.isArray(o.material)?o.material:[o.material];
        materials.forEach(m=>m.dispose());
        if(o instanceof THREE.InstancedMesh)o.dispose();
      }
    });
    this.scene.clear();
  }
}
