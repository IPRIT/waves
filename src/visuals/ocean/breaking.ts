import { coastUV } from './coast';
import { flow } from './shallows';
import * as THREE from 'three';
import { getWasmSprayViews, stepSprayWasm } from '../../engine/wasmKernel';
import type { Coast } from './coast';
import type { Boulder } from './rocks';
import { shared, type Uniforms } from './sky';
import { arrivalOffset, breakProgress, clamp, crestSlope, frontOffset, shoalingGroup, smooth, TAU, type WaveTrain } from './waveTrain';

const sprayVertex=/* glsl */ `
  attribute float aAlpha,aSize,aKind;
  attribute vec3 aVelocity;
  uniform float uScalePx;
  varying float vAlpha,vKind;
  varying vec2 vDir;
  varying vec3 vWorld;
  void main(){
    vec4 p=viewMatrix*vec4(position,1.);
    float metresToPx=uScalePx/max(.6,-p.z);
    vWorld=position;
    vAlpha=aAlpha*(1.-smoothstep(70.,210.,-p.z));
    vKind=aKind;
    vec2 speed=(mat3(viewMatrix)*aVelocity).xy;
    vDir=speed/max(.001,length(speed));
    gl_Position=projectionMatrix*p;
    gl_PointSize=clamp(aSize*metresToPx,1.,aKind>.5?86.:8.);
  }`;
const sprayFragment=/* glsl */ `${shared}
  varying float vAlpha,vKind;
  varying vec2 vDir;
  varying vec3 vWorld;
  void main(){
    if(vAlpha<.002)discard;
    vec2 p=gl_PointCoord-.5;
    float radial=dot(p,p);
    float a=1.-smoothstep(.0,.25,radial);
    if(vKind<.5){
      float narrow=abs(dot(vec2(vDir.y,vDir.x),p));
      a*=1.-smoothstep(.0,.18,narrow);
    }else{
      a*=texture2D(uLace,gl_PointCoord*.42+vWorld.xz*.107).r*.84;
    }
    vec3 ray=normalize(vWorld-cameraPosition);
    float theta=acos(clamp(-dot(ray,uSun),-1.,1.));
    vec3 dispersion=exp(-pow(abs((vec3(.734,.721,.704)-theta)*88.),vec3(2.)));
    float halo=uDay*(1.-overcast())*smoothstep(.0,.16,uSun.y)*step(.5,vKind);
    vec3 light=vec3(.89,.953,.972)*lightColor()+dispersion*.25*halo;
    gl_FragColor=vec4(light,a*vAlpha);
  }`;

const curlVertex=/* glsl */ `${shared}
  ${flow}
  ${coastUV}
  // The travelling lip has its own mesh. Its root starts inside the opaque
  // face, its tip hooks underneath, and a short return closes the torn edge.
  attribute vec3 aRoll;
  varying vec3 vWorld,vN;
  varying float vRelease,vT,vResolved;
  void main(){
    float t=uv.y, age=aRoll.y, amount=aRoll.x;
    float massive=smoothstep(2.,11.,uH);
    float collapse=smoothstep(.85,1.47,age);
    float rough=1./(1.+.27*amount);
    float foamy=noise(vec2(position.x*.35,t*.71+uTime*.22));
    float fracture=noise(vec2(position.x*.79,t+.12*uTime));
    // The upper face follows the jet from its root to the nose. Return
    // along the lower face, keeping finite thickness and a rounded edge.
    // The centre line advances at O(sqrt(g H)) and falls under gravity.
    // Work in local height and sqrt(2H/g) units for scale invariance.
    float turn=smoothstep(.56,.70,t);
    float side=1.-2.*turn;
    float span=min(sat((t-.155)/.41),sat((1.-t)/.31));
    float ageAtTip=clamp(.17+.86*age,.0,1.18-.13*massive);
    float crenulation=noise(vec2(position.x*1.72+uTime*.61,t*.45-uTime*.33));
    // Bound the *metres* of shear on the sheet. Scaling a centimetre
    // ripple by the entire wave height produced long solid curtains.
    float tau=span*ageAtTip*(1.+rough*(.107*(foamy-.5)+.064*(crenulation-.5)));
    float crossWind=rough*((fracture-.5)*.11+(foamy-.5)*.19);
    float speed=.92+crossWind;
    vec2 tangent=normalize(vec2(speed,.18-1.88*tau));
    vec2 outward=vec2(-tangent.y,tangent.x);
    vec2 path=vec2(-.055+speed*tau,.018+.18*tau-.94*tau*tau);
    float apart=(.135-.067*span)*(.88+.21*fracture+.17*foamy);
    path+=apart*(outward*side+tangent*sin(PI*turn));
    path+=vec2(-.39,-.59)*(1.-smoothstep(.0,.188,t));
    path.y-=.91*collapse*(.76+.24*span);
    path.y+=rough*(.083*(foamy-.5)+.047*(fracture-.5)+.071*span*span*(crenulation-.5));
    vec2 advance=normalize(vec2(aRoll.z,1.));
    vec2 xz=position.xz+advance*amount*path.x;
    float bed=texture2D(uTerrain,coastUV(position.xz)).g;
    float depth=max(.0,uTide-bed);
    float mask=flowAmount(position.xz,depth)*(1.-.94*smoothstep(.06,.68,depth/uDb));
    vec4 fluid=texture2D(uFlow,flowUV(position.xz));
    float lifted=mix(position.y,bed+fluid.r+.047*amount,mask);
    vWorld=vec3(xz.x,lifted+amount*path.y,xz.y);
    vec2 direction=outward*side+tangent*sin(PI*turn);
    vN=vec3(advance.x*direction.x,direction.y,advance.y*direction.x);
    vRelease=age;
    vT=t;
    float dist=length(position-cameraPosition);
    // At a distance the displaced surface is the carrier. Do not draw a
    // razor-thin independent sheet through its coarser triangles.
    vResolved=smoothstep(.11,.47,amount)*(1.-smoothstep(19.,55.,dist/max(.68,min(amount,16.))));
    gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.);
  }`;
const curlFragment=/* glsl */ `${shared}
  varying vec3 vWorld,vN;
  varying float vRelease,vT,vResolved;
  void main(){
    if(vRelease<-.52||vRelease>2.12)discard;
    float rolled=smoothstep(-.36,.97,vRelease);
    float crash=smoothstep(.63,1.35,vRelease);
    vec2 uv=vec2(vWorld.x*.206,vT*.23+vWorld.y*.106-uTime*.187);
    vec3 wisps=texture2D(uFoam,uv+.16*texture2D(uFoam,uv*.43).rg).rgb;
    float fizz=texture2D(uLace,(vWorld.xz+vec2(.0,.63)*vWorld.y+wisps.xy*.15)*.84+vec2(.01,-.14)*uTime).r;
    float torn=texture2D(uFoam,vec2(vWorld.x*.74,vT*.43-uTime*.385)).b;
    float coverage=vResolved*smoothstep(.0,.155,vT)*(1.-smoothstep(.87,1.,vT));
    coverage*=smoothstep(-.34,.25,vRelease)*(1.-smoothstep(1.05,1.72,vRelease));
    if(coverage<.012)discard;
    vec3 N=normalize(vN+.28*(wisps-.5)+.17*(torn-.5));
    float shade=.42+.47*max(.0,dot(N,uSun))+.17*wisps.r;
    float cavity=smoothstep(.61,.73,vT)*(1.-crash)*(1.-smoothstep(.015,.39,normalize(cameraPosition-vWorld).y));
    float rim=exp(-sq((vT-.625)/.107));
    float vein=texture2D(uFoam,vec2(vWorld.x*.460,vWorld.y*.26+.22*uTime)+.12*wisps.rg).b;
    float tip=exp(-sq((vT-.642)/.045));
    coverage*=1.-tip*(.08+.74*smoothstep(.33,.74,vein+.43*fizz-.19));
    float drop=smoothstep(.31,.60,vT)*(1.-smoothstep(.72,.93,vT));
    float spray=smoothstep(2.,10.,uH)*smoothstep(.28,.99,vRelease);
    // The thin fringe breaks into airborne droplets during impact.
    // Sample in world metres so a tall face retains fine-scale structure.
    vec2 curtain=vec2(vWorld.x,vWorld.y-.45*vWorld.z+uTime*2.7);
    vec3 streaks=texture2D(uFoam,curtain*vec2(.26,.143)+.064*wisps.rg).rgb;
    float lace=texture2D(uLace,.52*curtain+.15*streaks.xy).r;
    float shred=1.-smoothstep(.23,.76,.53*lace+.26*streaks.g+.21*vein);
    coverage*=1.-spray*drop*(.44+.55*shred);
    coverage*=1.-smoothstep(.65,1.24,vRelease)*smoothstep(3.,11.,uH)*.9;
    if(coverage<.025)discard;
    float air=mix(.37*fizz+.37*wisps.g+.29*torn,.49*lace+.51*streaks.r,.67*spray);
    vec3 inside=mix(vec3(.032,.38,.378),vec3(.03,.20,.247),cavity);
    inside*=.76+.55*shade;
    inside+=vec3(.041,.18,.17)*fizz*(1.-cavity);
    vec3 foam=mix(vec3(.44,.596,.628),vec3(.99,.984,.959),sat(shade*.79+.45*fizz+.39*(torn-.5)));
    float cap=smoothstep(.18,.79,air+.29*rim+.41*crash+.16*rolled-.061+.23*(vein-.5));
    cap*=smoothstep(.086,.31,vT)*(1.-.86*cavity);
    foam*=.86+.25*air;
    coverage*=.79+.21*smoothstep(.06,.68,air+crash*.27);
    float topDown=abs(normalize(cameraPosition-vWorld).y);
    coverage*=1.-.36*topDown;
    // The core of a thick lip is opaque. Only its airborne fringe can
    // show the horizon through it. Keep the taper along both shoulders.
    float shell=smoothstep(.04,.18,vT)*(1.-smoothstep(.72,.93,vT));
    float dense=smoothstep(.45,3.,uH)*smoothstep(-.28,.01,vRelease)
      *(1.-smoothstep(.68,1.14,vRelease))*vResolved;
    coverage=max(coverage,shell*dense*(.96-.55*spray*drop*shred));
    float falloff=smoothstep(.18,.57,vT)*smoothstep(.12,1.11,vRelease);
    foam*=mix(vec3(1.),vec3(.65,.78,.85)+.15*streaks.b,falloff);
    vec3 c=mix(inside,foam,cap)*lightColor()*cloudTransmission(vWorld);
    gl_FragColor=vec4(atmosphere(c,length(vWorld-cameraPosition)),coverage);
  }`;

// Each column of the curling sheet also carries a sparse set of small
// aerated parcels. Lifetime is continuous in the moving reference frame;
// their centres follow short gravity arcs and are advected by the wind.
const aerationVertex=/* glsl */ `${shared}
  ${flow}
  ${coastUV}
  attribute vec3 aRoll;
  uniform float uScalePx;
  varying vec4 vMist;
  varying vec3 vWorld;
  void main(){
    float h=aRoll.x;
    float stage=aRoll.y;
    float distanceToEye=length(cameraPosition-position);
    if(stage<-.05 || stage>2.26 || h<.045 || distanceToEye>175.){
      gl_Position=vec4(3.,3.,3.,1.);
      gl_PointSize=1.;vMist=vec4(0.);vWorld=position;
      return;
    }
    vec2 key=vec2(uv.x*5291.,uv.y*213.1);
    float seed=hash(key);
    float spin=hash(key+41.);
    float drift=hash(key.yx-6.56);
    float age=fract(uTime*(.89+.65*spin)+seed);
    float crest=smoothstep(-.05,.31,stage)*(1.-smoothstep(.77,1.52,stage));
    float collision=smoothstep(.71,1.27,stage)*(1.-smoothstep(1.42,2.26,stage));
    float jet=step(.60,uv.y);
    float strength=mix(crest,collision,jet);
    float v0=sqrt(9.80665*h)*(.22+.39*drift+.36*jet);
    float seconds=age*2.*v0/9.80665;
    vec2 advance=normalize(vec2(aRoll.z,1.));
    float release=smoothstep(-.31,.86,stage);
    float across=(.025+.32*release+.42*jet+.16*drift)*h;
    vec2 driftWind=uWindDir.xz*min(1.1,uWind)*seconds*(.18+.54*seed);
    vec2 xz=position.xz+advance*(across+seconds*(.27+jet*.64+seed)*sqrt(h))
              +vec2((spin-.5)*.81,0.)+driftWind;
    float bed=texture2D(uTerrain,coastUV(position.xz)).g;
    float d=max(.0,uTide-bed);
    float mask=flowAmount(position.xz,d)*(1.-.94*smoothstep(.06,.68,d/uDb));
    float anchor=mix(position.y,bed+texture2D(uFlow,flowUV(position.xz)).r,mask);
    float y=anchor+h*(.081-.51*jet+.106*(seed-.5))+seconds*(v0-4.903325*seconds);
    vWorld=vec3(xz.x,y,xz.y);
    float life=smoothstep(.0,.13,age)*(1.-smoothstep(.36,1.,age));
    float volume=min(h,5.6)*(.061+.217*seed+.104*jet)*(.72+.73*age);
    // Fine shreds peel from the moving edge before impact. Unlike wind
    // spray their initial vertical velocity points down along the sheet.
    if(uv.y>.31&&uv.y<.60){
      float tau=clamp(.17+.86*stage,.0,1.18-.13*smoothstep(2.,11.,uH))*(.95+.092*spin)+.18*age;
      vec2 offset=vec2(-.04+.95*tau,.018+.18*tau-.94*tau*tau);
      vWorld.xz=position.xz+advance*h*offset.x+vec2((seed-.5)*.51,.0)+driftWind*.48;
      vWorld.y=anchor+h*(offset.y+.14*(drift-.52));
      strength=smoothstep(.12,.48,stage)*(1.-smoothstep(.84,1.24,stage));
      volume=min(h,8.)*(.051+.096*drift+.063*age);
      life*=1.22;
    }
    vec4 projected=viewMatrix*vec4(vWorld,1.);
    float visible=1.-smoothstep(84.,175.,distanceToEye);
    vMist=vec4(strength*life*visible,seed,age,spin);
    gl_PointSize=clamp(volume*uScalePx/max(.48,-projected.z),1.,104.);
    gl_Position=projectionMatrix*projected;
  }`;
const aerationFragment=/* glsl */ `${shared}
  varying vec4 vMist;
  varying vec3 vWorld;
  void main(){
    if(vMist.x<.012)discard;
    vec2 local=gl_PointCoord-.5;
    float r=length(local);
    if(r>.5)discard;
    float a=6.28*vMist.y+vMist.z*.84;
    vec2 uv=mat2(cos(a),sin(a),-sin(a),cos(a))*local;
    vec2 field=uv*.39+vMist.yw;
    vec3 n=texture2D(uFoam,field).rgb;
    float fine=texture2D(uLace,field*1.18+n.rg*.063).r;
    float powder=smoothstep(.09,.69,n.r*.71+n.b*.36+fine*.52);
    float spread=1.-smoothstep(.06,.48,r+.107*(n.r-.43));
    float alpha=vMist.x*powder*spread*(.23+.46*fine)*(1.-.65*vMist.z);
    vec3 light=mix(vec3(.617,.779,.802),vec3(1.,.992,.966),sat(.51-.56*local.y+.31*n.g));
    vec3 c=light*lightColor()*cloudTransmission(vWorld)+vec3(.114,.095,.064)*uDay*clearSun();
    gl_FragColor=vec4(atmosphere(c,length(vWorld-cameraPosition)),alpha);
  }`;

const ROWS=22;
const BANDS=8;
const HALF_LENGTH=216;
const droplets=620;
export class Breakers {
  readonly group=new THREE.Group();
  private v=getWasmSprayViews();
  private strip:THREE.Mesh<THREE.BufferGeometry,THREE.ShaderMaterial>;
  private aerosol:THREE.Points<THREE.BufferGeometry,THREE.ShaderMaterial>;
  private points:THREE.Points<THREE.BufferGeometry,THREE.ShaderMaterial>;
  private surface:Float32Array;
  private roll:Float32Array;
  private emit:Float32Array;
  private anchors:Float32Array;
  private cursor=0;
  private columns:number;
  private flux=0;
  private count=0;
  private lastLimit=0;

  constructor(private u:Uniforms,private coast:Coast,private stone:Boulder[],mobile:boolean){
    const cols=this.columns=mobile ? 345 : 687;
    const total=BANDS*cols*ROWS;
    const geo=new THREE.BufferGeometry();
    this.surface=new Float32Array(total*3);
    this.roll=new Float32Array(total*3);
    this.anchors=new Float32Array(cols*3);
    this.emit=new Float32Array(BANDS*cols*4);
    const uv=new Float32Array(total*2),idx=[];
    for(let i=0;i<cols;i++){
      // Finer columns around the central lineup while keeping exactly
      // the same samples every frame, independent of the camera.
      const t=i/(cols-1)*2-1;
      const x=t*(.54+.46*t*t)*HALF_LENGTH;
      const z=coast.shoreAt(x);
      this.anchors[3*i]=z;
      this.anchors[3*i+1]=clamp((coast.shoreAt(x-1)-coast.shoreAt(x+1))*.5,-.47,.47);
      this.anchors[3*i+2]=x;
    }
    for(let b=0;b<BANDS;b++)for(let i=0;i<cols;i++)for(let j=0;j<ROWS;j++){
      const k=(b*cols+i)*ROWS+j;
      uv[2*k]=i/(cols-1);uv[2*k+1]=j/(ROWS-1);
      if(i&&j)idx.push(k-ROWS-1,k-ROWS,k,k-ROWS-1,k,k-1);
    }
    geo.setIndex(idx);
    geo.setAttribute('uv',new THREE.BufferAttribute(uv,2));
    geo.setAttribute('position',dynamic(this.surface,3));
    geo.setAttribute('aRoll',dynamic(this.roll,3));
    this.strip=new THREE.Mesh(geo,new THREE.ShaderMaterial({uniforms:u,vertexShader:curlVertex,fragmentShader:curlFragment,
      transparent:true,depthWrite:true,side:THREE.FrontSide}));
    this.strip.frustumCulled=false;
    this.strip.renderOrder=3;
    this.strip.layers.set(2);
    const mist=new THREE.BufferGeometry();
    for(const name of ['position','aRoll','uv'])mist.setAttribute(name,geo.attributes[name]);
    this.aerosol=new THREE.Points(mist,new THREE.ShaderMaterial({
      uniforms:u,vertexShader:aerationVertex,fragmentShader:aerationFragment,transparent:true,depthWrite:false,
    }));
    this.aerosol.frustumCulled=false;
    this.aerosol.layers.set(2);
    this.aerosol.renderOrder=4;
    this.group.add(this.aerosol);
    const particles=new THREE.BufferGeometry();
    const v=this.v;
    v.lives.fill(0);v.alphas.fill(0);v.positions.fill(-100);
    v.obstacles.fill(0);
    stone.forEach((s,i)=>v.obstacles.set([s.x,s.z,s.radius,s.y],i*4));
    particles.setAttribute('position',dynamic(v.positions,3));
    particles.setAttribute('aVelocity',dynamic(v.velocities,3));
    particles.setAttribute('aAlpha',dynamic(v.alphas,1));
    particles.setAttribute('aSize',dynamic(v.sizes,1));
    particles.setAttribute('aKind',dynamic(v.kinds,1));
    this.points=new THREE.Points(particles,new THREE.ShaderMaterial({uniforms:u,vertexShader:sprayVertex,fragmentShader:sprayFragment,transparent:true,depthWrite:false}));
    this.points.renderOrder=4;
    this.points.layers.set(2);
    this.points.frustumCulled=false;
    this.group.add(this.strip,this.points);
  }

  update(train:WaveTrain,camera:THREE.Camera,dt:number,budget:number) {
    const u=this.u,H=train.height,V=camera.position;
    this.group.visible=H>.12&&u.uCut.value<.5&&V.y<265;
    if(!this.group.visible)return;
    const clock=u.uClock.value, time=u.uTime.value;
    const storm=smooth(2.5,12,H);
    const base=TAU*Math.floor(clock/TAU);
    const focus=train.at(train.breaker)/TAU;
    const skip=Math.max(0,Math.floor(focus)-2);
    const end=Math.min(BANDS,3+Math.ceil((train.at(1.76*train.breaker)+Math.abs(train.alongK)*HALF_LENGTH)/TAU)-skip);
    const cols=this.columns;
    let active=0;
    this.count=0;
    for(let b=0;b<end;b++){
      const phi=base+(b-1+skip)*TAU-clock;
      let visible=false;
      for(let i=0;i<cols;i++){
        const x=this.anchors[3*i+2];
        const basePhase=phi-x*train.alongK-frontOffset(x,time)*(1-storm);
        let phase=basePhase-arrivalOffset(train,this.anchors[3*i],0);
        let s=train.distanceAt(phase);
        let d=s+train.line;
        // Solve for z in the same progressively straightened phase frame as
        // the main sea mesh. Using just shoreZ - d detaches long offshore lips.
        const bend=.00018*x*x;
        let z=this.anchors[3*i]*(1-storm)-d+storm*bend;
        for(let q=0;q<5;q++){
          const sd=this.coast.sample(x,z);
          phase=basePhase-arrivalOffset(train,z,sd);
          s=train.distanceAt(phase);d=s+train.line;
          const along=sd+clamp(-z-sd,-90,90)*smooth(80,415,sd);
          const error=along+(-z+bend-along)*storm-d;
          z+=clamp(error,-18,18);
          if(Math.abs(error)<.018)break;
        }
        const depth=Math.max(0,train.tide-this.coast.sample(x,z,1));
        const group=shoalingGroup(train,time,x,s);
        const ratio=depth/Math.max(.05,train.depthAtBreak*group);
        const activeH=H*group;
        const age=breakProgress(train,x,time,phase,group,depth);
        const breaker=smooth(.19,.62,activeH)*smooth(.08,.58,ratio)*(1-smooth(1.24,1.81,ratio));
        const peel=smooth(-.59,.18,age)*(1-smooth(1.31,2.18,age));
        const release=breaker*peel*(1-smooth(177,216,Math.abs(x)))
          *(1-smooth(50,103,Math.abs(this.anchors[3*i])));
        const k=train.at(s,1);
        const along=train.alongK+crestSlope(x,time)*(1-storm);
        const A=Math.min(.337/Math.hypot(k,along),train.at(s,2)*group,.555*depth+.04*Math.min(1,H));
        const dir=clamp(this.anchors[3*i+1]*(1-storm)-along/Math.max(.035,k),-.55,.55);
        const secondary=Math.min(H*.105,u.uSecondary.value*.26+.022*H)*smooth(0,.75,depth)*(1-storm)
          *Math.cos(phase*1.36+x*u.uSecAngle.value+u.uShortPhase.value);
        const scale=A*(1.96-.19*storm)*smooth(.0,.75,release);
        const y=train.tide+A*(1.211+.12*release)+secondary-.17*A*(1-release);
        if(scale>.01){
          visible=true;
          if(age>.19 && release>.21 && Math.abs(x-V.x)<92 && Math.abs(z-V.z)<100){
            const n=this.count++*4;
            this.emit[n]=x;this.emit[n+1]=y;this.emit[n+2]=z;this.emit[n+3]=scale;
          }
        }
        let offset=(active*cols+i)*ROWS*3;
        for(let j=0;j<ROWS;j++){
          this.surface[offset]=x;
          this.surface[offset+1]=y;
          this.surface[offset+2]=z;
          this.roll[offset]=scale;
          this.roll[offset+1]=clamp(age,-2,3);
          this.roll[offset+2]=dir;
          offset+=3;
        }
      }
      if(visible)active++;
    }
    this.strip.visible=active>0;
    this.aerosol.visible=active>0&&H>.16&&V.y<104&&budget>80;
    this.aerosol.geometry.setDrawRange(0,active*cols*ROWS);
    const geo=this.strip.geometry;
    geo.setDrawRange(0,active*(cols-1)*(ROWS-1)*6);
    if(active){
      for(const name of ['position','aRoll']){
        const attr=geo.getAttribute(name) as THREE.BufferAttribute;
        attr.clearUpdateRanges();
        attr.addUpdateRange(0,active*cols*ROWS*3);
        attr.needsUpdate=true;
      }
    }
    const limit=Math.min(droplets,budget);
    const v=this.v;
    if(limit!==this.lastLimit){
      v.lives.fill(0,Math.min(limit,this.lastLimit));v.alphas.fill(0,Math.min(limit,this.lastLimit));
      this.lastLimit=limit;
    }
    this.points.visible=u.uDay.value>.08 && limit>0 && H>.22;
    if(!this.points.visible)return;
    this.flux+=dt*limit*clamp(H*.91,.06,2.4);
    let num=Math.min(Math.floor(this.flux),limit);
    this.flux-=num;
    while(num-->0){
      const rock=this.stone.length>0&&Math.random()<.14;
      let x:number,y:number,z:number,size:number;
      if(rock){
        const obstacle=this.stone[Math.floor(Math.random()*this.stone.length)];
        const p=train.at(this.coast.sample(obstacle.x,obstacle.z)-train.line)+clock+obstacle.x*train.alongK;
        if(Math.cos(p)<.44)continue;
        x=obstacle.x;y=train.tide+H*.26;z=obstacle.z-obstacle.radius;size=Math.min(2.2,H);
      }else{
        if(!this.count)continue;
        const k=4*Math.floor(Math.random()*this.count);
        x=this.emit[k]+Math.random()-.5;y=this.emit[k+1];z=this.emit[k+2];
        size=Math.min(2.9,this.emit[k+3]);
        if(size<.14||Math.random()>.34+size*.7)continue;
      }
      const i=this.cursor++%limit,j=i*3;
      const mist=Math.random()<.31;
      const speed=(rock?4.7:2.41)*Math.sqrt(size);
      v.positions[j]=x;v.positions[j+1]=y+size*.021;v.positions[j+2]=z+size*(.16+Math.random()*.4);
      v.velocities[j]=(Math.random()-.5)*speed;
      v.velocities[j+1]=speed*(.16+Math.random()*.93);
      v.velocities[j+2]=(rock?-1:1)*(.35+Math.random()*.67)*speed;
      v.ages[i]=0;v.lives[i]=(.42+.51*Math.random())*(mist?1.32:1);
      v.kinds[i]=mist?1:0;
      v.sizes[i]=mist?(.19+.55*Math.random())*size:.012+.028*Math.random();
    }
    const wind=u.uWind.value*10;
    stepSprayWasm(limit,dt,u.uWindDir.value.x*wind,u.uWindDir.value.z*wind,9.80665,.11,train.tide,this.stone.length);
    this.points.geometry.setDrawRange(0,limit);
    for(const k in this.points.geometry.attributes)this.points.geometry.attributes[k].needsUpdate=true;
  }
}
function dynamic(a:Float32Array,n:number){
  return new THREE.BufferAttribute(a,n).setUsage(THREE.DynamicDrawUsage);
}
