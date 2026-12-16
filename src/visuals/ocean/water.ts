import { plumeCoordinates } from './suspension';
import { hullContact } from './yachts';
import { flow } from './shallows';
import { inundation } from './inundation';
import * as THREE from 'three';
import { coastUV } from './coast';
import { shared, type Uniforms } from './sky';
import { samples, type WaveTrain } from './waveTrain';

export function phaseTexture(train: WaveTrain) {
  // Manual interpolation works on WebGL2 without OES_texture_float_linear.
  const texture=new THREE.DataTexture(train.table,samples,1,THREE.RGBAFormat,THREE.FloatType);
  texture.needsUpdate=true;
  return texture;
}

// A solid core and concentric, indexed 2:1 clipmap rings. XY spacing is
// specified in metres by gridLocation(). At the outer edge a fine sample
// collapses onto its even neighbour, exactly matching the next level's hole.
// The exterior skirt beyond the last regular cell only covers the horizon.
const lastLevel = 6;
export function gridMesh(nx:number,nz:number) {
  const pos:number[] = [], indices:number[] = [];
  for(let level=0;level<=lastLevel;level++){
    const skirt = level===lastLevel ? 1:0;
    const rx=nx+skirt,rz=nz+skirt;
    const stride=2*rx+1;
    const ids=new Uint32Array(stride*(2*rz+1));
    for(let j=-rz;j<=rz;j++){
      for(let i=-rx;i<=rx;i++){
        if(level && Math.abs(i)<nx/2 && Math.abs(j)<nz/2)continue;
        const id=(j+rz)*stride+i+rx;
        const next=ids[id]=pos.length/3;
        pos.push(i,2**level,j);
        if(i===-rx||j===-rz)continue;
        if(level && i>-nx/2 && i<=nx/2 && j>-nz/2 && j<=nz/2)continue;
        const nw=ids[id-stride-1],sw=ids[id-1],ne=ids[id-stride];
        indices.push(nw,sw,ne,sw,next,ne);
      }
    }
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geo.setIndex(indices);
  return geo;
}

const optics = /* glsl */ `
uniform sampler2D uPhase;
uniform vec2 uAnchor;
uniform float uSecondary,uChop,uShortPhase,uSecAngle;
vec4 waveAt(float s){
  float tx=clamp(s*2.,0.,2047.);
  int ix=min(2046,int(tx));
  vec4 a=texelFetch(uPhase,ivec2(ix,0),0);
  vec4 b=texelFetch(uPhase,ivec2(ix+1,0),0);
  vec4 v=mix(a,b,tx-float(ix));
  v.x+=v.y*(s-tx*.5);
  return v;
}
float wkbDistance(vec2 p,float d){
  // Conform to the mapped shore in the surf zone. Offshore, phase fronts
  // approach planes. Bound the bend so there is no phase reversal at a cape.
  return d + clamp(-p.y-d,-90.,90.)*smoothstep(80.,415.,d);
}
float windWave(vec2 p,vec2 dir,float k,float phase,float weight,inout vec2 gradient){
  float a=k*dot(p,dir)-phase;
  gradient+=dir*k*cos(a)*weight;
  return sin(a)*weight;
}
`;

export const surfaceField = /* glsl */ `${shared}
${flow}
${coastUV}
${optics}
${inundation}
varying vec2 vBore;
varying vec3 vWorld,vNormal;
varying vec4 vSurf,vWave;
uniform vec4 uImpacts[12];
uniform sampler2D uShadow,uLightField;
uniform mat4 uLightVP;
uniform float uShadowStep;
varying vec3 vExposure;
// Use the same light-space coordinates as the terrain. Four depth tests
// soften the shadow of a sail or a tree before interpolation on the sea.
float directSun(vec3 world){
  vec3 uvw=(uLightVP*vec4(world,1.)).xyz*.5+.5;
  float edge=max(abs(uvw.x-.5),abs(uvw.y-.5));
  if(edge>=.5||uShadowStep<.00001)return 1.;
  vec2 stepUV=vec2(uShadowStep,0.);
  vec2 corner=floor(uvw.xy/uShadowStep-.5)+.5;
  vec2 st=uvw.xy/uShadowStep-corner;
  vec2 uv=corner*uShadowStep;
  vec4 depths=vec4(texture2D(uShadow,uv).r,texture2D(uShadow,uv+stepUV.xy).r,
    texture2D(uShadow,uv+stepUV.yx).r,texture2D(uShadow,uv+stepUV.xx).r);
  vec4 v=step(vec4(uvw.z-.00038),depths);
  return mix(mix(mix(v.x,v.y,st.x),mix(v.z,v.w,st.x),st.y),1.,smoothstep(.41,.5,edge));
}
void surfaceAt(vec2 p){
  vec2 uv=coastUV(p);
  vec4 bed=texture2D(uTerrain,uv);
  float d=bed.r;
  float s=d-uLine;
  float range=length(vec3(p.x,uTide,p.y)-cameraPosition);
  float storm=smoothstep(2.5,12.,uH);
  float offshore=smoothstep(410.,950.,d);
  float path=mix(wkbDistance(p,d),-p.y,offshore)-uLine;
  path=mix(path,-p.y-uLine+.00018*min(250000.,p.x*p.x),storm);
  vec4 tbl=waveAt(path);
  // Phase grows seaward. Adding the clock therefore sends every crest inland.
  float ph=tbl.x+uKx*p.x+frontOffset(p.x)*(1.-storm)+arrivalOffset(p.y,d)+uClock;
  float k=tbl.y;
  vec2 grad=vec2(0.,-1.);
  if(abs(d)<420. && range<1500.){
    vec2 h=vec2(1./float(textureSize(uTerrain,0).x),0.);
    vec2 g=vec2(texture2D(uTerrain,uv+h.xy).x-texture2D(uTerrain,uv-h.xy).x,
      texture2D(uTerrain,uv+h.yx).x-texture2D(uTerrain,uv-h.yx).x);
    grad=mix(g/max(.001,length(g)),grad,smoothstep(70.,340.,d));
  }
  grad=mix(grad,vec2(.00036*clamp(p.x,-480.,480.),-1.),storm);
  vec2 waveVec=k*grad+vec2(uKx+(1.-storm)*crestSlope(p.x),0.);
  float localK=max(.0001,length(waveVec));
  float depth=max(.0,uTide-bed.y);
  float depthRatio=depth/uDb;
  float group=waveSet(uTime+tbl.x/uOmega*mix(1.08,1.9,smoothstep(1.,23.,depth)),p.x);
  float gain=mix(crestGain(p.x),1.,storm);
  group*=gain;
  float shoal=1.-smoothstep(.77,1.46,depthRatio/max(.18,group));
  float steep=smoothstep(.08,.44,uH*group);
  float slopeZone=1.-smoothstep(.88,1.72,depthRatio/max(.45,group));
  float relative=atan(sin(ph),cos(ph));
  float age=breakingAge(p.x,tbl.x,relative,group,depth);
  float spill=smoothstep(-.52,1.12,age);
  float release=smoothstep(.28,.92,group)*(.22+.78*spill);
  float energy=slopeZone*steep*smoothstep(-2.,.24,s)*(.18+.97*release)
        *mix(.12,1.,spill);
  float roll=smoothstep(.32,.96,group)*steep*(1.-smoothstep(1.1,2.2,depthRatio));
  float lod=1.-smoothstep(54./max(.041,k),152./max(.041,k),range);
  float A=min(.337/localK,tbl.b*group)*lod;
  A=min(A,.555*depth+.04*min(1.,uH));
  float cp=cos(ph),sp=sin(ph);
  float shape=clamp(.24+.66*roll+.29*shoal,.0,1.);
  float f=boundShape(ph,shape);
  float dF=(boundShape(ph+.014,shape)-boundShape(ph-.014,shape))/.028;
  // Carry a steepening leading face all the way down to the trough.
  // Use the same smooth minimum as the CPU profile and its analytic slope.
  float resolvedFace=1.-smoothstep(110.,260.,range/max(1.,uH));
  float barrel=smoothstep(-1.35,-.12,age)*(1.-smoothstep(1.08,2.54,age))*smoothstep(.16,.56,depthRatio)*smoothstep(.21,.88,uH)
    *(1.-smoothstep(1.04,1.58,depthRatio/max(.31,group)));
  barrel*=resolvedFace;
  if(barrel>.0 && relative<.0){
    float width=max(.055,k*max(.42,2.65*A));
    float q=sat(-relative/width);
    float r=sat((-relative-width)/1.5);
    float cap=1.41-1.83*q*q*(3.-2.*q)-.15*r*r*(3.-2.*r);
    float blend=sat(.5+(f-cap)/.16);
    float slope=10.98*q*(1.-q)/width+.6*r*(1.-r);
    f+=barrel*blend*(cap-f-.08*(1.-blend));
    dF=mix(dF,slope,barrel*blend);
  }
  float squeeze=.88+shoal*(1.12-.46*storm);
  float forward=A*squeeze*sp;
  vec2 flatNormal=waveVec/max(localK,.001);
  vec2 xz=p-flatNormal*forward;
  float height=A*f;
  vec2 dh=waveVec*A*dF/max(.48,1.-A*squeeze*localK*cp);
  // Oblique secondary train and a small dispersive wind sea. None in flat water.
  float secondaryAmp=min(uH*.105,uSecondary*.26 + .022*uH)*smoothstep(.0,.75,depth)*lod*(1.-storm);
  float secondary=tbl.x*1.36+p.x*uSecAngle+uShortPhase;
  height+=secondaryAmp*cos(secondary);
  dh-=secondaryAmp*sin(secondary)*(1.36*k*grad+vec2(uSecAngle,0.));
  float small=smoothstep(.0,1.42,depth)*(1.-smoothstep(65.,230.,range))*(1.-storm);
  float chop=uChop*small*(.37+.63*smoothstep(.9,3.8,depth));
  // Lift a wind sea under the shorter trains. The spreading angles
  // follow the weather, and the dispersion frequencies stay in seconds.
  vec2 down=uWindDir.xz;
  vec2 diagonal=mat2(.826,.564,-.564,.826)*down;
  vec2 dp=vec2(0.);
  float long0=windWave(p,diagonal,.342,uTime*1.831,1.13,dp);
  float long1=windWave(p,mat2(.921,-.39,.39,.921)*down,.471,uTime*2.15,.84,dp);
  float h0=windWave(p,uWindDir.xz,.76,uTime*2.731,1.,dp);
  float h1=windWave(p,vec2(.452,-.892),1.376,uTime*3.674,.62,dp);
  float h2=windWave(p,vec2(-.725,-.689),.53,uTime*2.28,.64,dp);
  float h3=windWave(p,vec2(.132,-.991),.97,uTime*3.085,.49,dp);
  // Short, independently travelling gravity waves displace real vertices.
  // Fade each band before the lattice becomes too coarse to represent it.
  float micro=1.-smoothstep(10.,28.,range);
  float h4=windWave(p,vec2(-.246,.969),2.49,uTime*4.942,.52*micro,dp);
  float h5=windWave(p,vec2(.627,.779),3.38,uTime*5.758,.32*micro,dp);
  float h6=windWave(p,vec2(-.884,.468),1.83,uTime*4.237,.41*(1.-smoothstep(18.,46.,range)),dp);
  float windY=(long0+long1+h0+h1+h2+h3+h4+h5+h6)*chop;
  // Asymmetric wind-wave crests. Displace laterally only away from
  // the primary breaker so a plunging front cannot fold over itself.
  float windSteep=.34*smoothstep(1.6,4.5,depth);
  height+=windY+windSteep*windY*windY;
  xz+=dp*chop*windSteep;
  dp*=1.+2.*windSteep*windY;
  float wakeScale=smoothstep(.04,.9,uH)*(1.-storm)*smoothstep(.0,.49,depth)*(1.-smoothstep(64.,160.,range));
  float a0=p.x*.62-p.y*.283-uTime*2.59;
  float a1=.274*p.x-p.y*.451+uTime*2.275;
  height+=wakeScale*(.049*sin(a0)+.046*sin(a1));
  dh+=wakeScale*(.049*vec2(.62,-.283)*cos(a0)+.046*vec2(.274,-.451)*cos(a1));
  dh+=dp*chop;
  // The aerated front is lifted in geometry. Its footprint broadens after breaking.
  float crestDist=relative/max(k,.002);
  float ridge=exp(-sq((crestDist+.16*min(3.,uH))/max(.42,min(4.2,uH*1.06))));
  float billows=noise(vec2(p.x*.37,p.y*.21-uTime*.23));
  height+=min(1.2,uH)*.077*ridge*energy*(.16+1.4*billows)*small;
  float run=runup(p,d);
  float swash=1.-smoothstep(.0,4.2+min(uH,3.)*2.5+storm*38.,s);
  float waveY=uTide+height+run*uFace*.77*swash;
  // Counter-propagating circular ripples from mapped rocky margins.
  if(uH>.08 && abs(s)<30. && range<270.){
    for(int i=0;i<12;i++){
      vec4 rock=uImpacts[i];
      if(rock.z<.0)break;
      vec2 offset=p-rock.xy;
      float radius=length(offset);
      float away=radius-rock.z;
      if(away>14.)continue;
      float incoming=waveAt(rock.w-uLine).x+uKx*rock.x+uClock;
      float impact=incoming-.92*away;
      float reflected=min(.148,.14*uH)*exp(-.235*max(.0,away))*smoothstep(-.8,.0,away);
      waveY+=reflected*cos(impact);
      dh+=offset/max(.05,radius)*reflected*.92*sin(impact);
    }
  }
  float returning=(.5-.5*cos(uClock+uKx*p.x+frontOffset(p.x)))*uBackwash;
  float crossed=returning*exp(-abs(s)*.125)*min(1.,uH)*smoothstep(.0,.32,depth);
  float counter=uClock*2.-tbl.x*1.65+p.x*.225;
  waveY+=crossed*(.125*cos(counter)+.045*cos(3.1*counter));
  dh+=crossed*vec2(.045,-.21)*sin(counter);
  float shoreSlope=uFace;
  // Land can be hundreds of metres above water. Never lift a water vertex
  // to meet the terrain: a coarse triangle would become a vertical wall.
  waveY=mix(waveY,uTide+run*shoreSlope*.68,swash*smoothstep(-.3,1.3,-s));
  float resolved=flowAmount(p,depth);
  if(resolved>.0) {
    vec2 st=flowUV(p);
    vec4 flowData=texture2D(uFlow,st);
    float h=flowData.x;
    float waterLevel=bed.y+h;
    vec2 stepUV=vec2(.55,.55)/fieldSpan;
    vec2 rise=vec2(texture2D(uFlow,st+vec2(stepUV.x,0.)).r-texture2D(uFlow,st-vec2(stepUV.x,0.)).r,
      texture2D(uFlow,st+vec2(0.,stepUV.y)).r-texture2D(uFlow,st-vec2(0.,stepUV.y)).r)/1.1;
    float lip=.09*min(1.3,uH)*flowData.a*(.05+1.26*billows)*smoothstep(.06,.53,h);
    waterLevel=min(uTide+1.6*uH,waterLevel+lip);
    // The flux solver controls the thin returning sheet. It is too
    // diffusive to advect the incoming, still-unbroken wave.
    float blend=resolved*smoothstep(-1.85,-.03,uTide-bed.y)*(1.-.94*smoothstep(.06,.68,depth/uDb));
    float resolvedY=mix(min(bed.y-.019,uTide+1.18*uH),waterLevel,smoothstep(.001,.018,h));
    xz=mix(xz,p,blend);
    waveY=mix(waveY,resolvedY,blend);
    dh=mix(dh,rise-grad*mix(uRange,uFace,1.-smoothstep(.01,.54,depth)),.83*blend);
    energy=max(energy*.87,flowData.a*blend);
  }
  float uprush=sheetLevel(bed.y,run);
  // Preserve the rolling head as it crosses the inner surf zone. The
  // solver can diffuse a small crest over many metres of low-tide terrace.
  // Only restore the crest at the same travelling phase, never the trough.
  float offset=crestDist+.18*uH;
  float width=max(.42,uH*.92)*(offset<.0?.78:2.35);
  float tip=exp(-sq(offset/width));
  float approach=smoothstep(.0,2.4+uH*.86,s);
  float bore=smoothstep(.08,.38,uH*group)*max(approach,smoothstep(.0,.13,depthRatio))
    *(1.-smoothstep(.52,1.08,depthRatio))*(1.-smoothstep(1.38,2.91,abs(relative)));
  float head=.83*uH*min(1.94,group)*pow(max(.01,depthRatio),.19)*bore*tip*lod;
  float carry=max(.0,head-max(.0,waveY-uTide));
  // Keep the sharp shoreward edge aligned with the actual bore. The
  // smaller lateral eddies travel with it and avoid a uniform curtain.
  float boil=noise(vec2(p.x*.109+uTime*.19,crestDist*.23-uTime*.47));
  waveY+=carry*(1.+storm*.17*(boil-.5));
  dh=mix(dh,flatNormal*(-2.*head*offset/(width*width)),smoothstep(.0,.086,carry));
  energy=max(energy,bore*tip);
  float sheet=(1.-smoothstep(.05,.46,depth))*(1.-smoothstep(1.,2.45,bed.y-uTide))
    *smoothstep(.025,.19,uH)*smoothstep(-2.-min(7.,uH),-.31,bed.y-uTide);
  waveY+=max(0.,uprush-waveY)*sheet;
  float crag=noise(vec2(p.x*.63,p.y*.31-.12*uTime));
  float rim=exp(-sq((waveY-bed.y)/.164))*smoothstep(.04,.31,depth);
  waveY+=rim*(.014*sin(p.x*3.23+uTime*.66)+.043*(crag-.42))*steep;
  waveY+=smoothstep(.025,.3,depth)*(.016+.116*crag)*energy*ridge*min(uH,2.1);
  float crash=smoothstep(.61,1.19,age)*(1.-smoothstep(1.43,3.8,age));
  float roller=exp(-sq((crestDist+min(3.7,uH)*.64)/max(.26,min(uH,3.)*.86)));
  waveY+=crash*roller*energy*min(uH,2.4)*(.111+.148*billows+.118*(crag-.47));
  waveY+=energy*min(uH,1.24)*(.067*(crag-.5)+.065*(billows-.5))*smoothstep(.1,.45,depth);
  // Only the analytical run-up head may wet exposed sand. Decouple its
  // contact line from the moving triangles and the solver's dry-cell noise.
  float apron=(1.-smoothstep(.0,.078,depth))*smoothstep(-2.,-.8,uTide-bed.y)
    *smoothstep(.015,.14,uH)*(1.-storm)*smoothstep(.68,.95,bed.b);
  waveY=mix(waveY,uprush,apron);
  xz=mix(xz,p,apron);
  dh*=1.-apron;
  if(uNai>.5 && d<.0){
    float sheltered=smoothstep(2.,16.,-d)*max(smoothstep(.01,.31,bed.w),
      (1.-smoothstep(55.,103.,abs(p.x+233.)))*smoothstep(-15.,12.,p.y));
    waveY=mix(waveY,mix(uTide,max(-.02,uTide),smoothstep(6.,39.,p.y)),sheltered);
    dh*=1.-sheltered;
    energy*=1.-sheltered;
    xz=mix(xz,p,sheltered);
  }
  vBore=vec2(0.);
  if(uTsunami>.5){
    float dip=withdrawal(d)*(1.-smoothstep(.05,.4,bed.w));
    float quiet=smoothstep(.0,.24,dip);
    waveY=withdrawalLevel(dip,waveY);
    xz=mix(xz,p,quiet);
    dh*=1.-quiet;
    energy*=1.-quiet;
    vec3 surge=inlandBore(p,d,uv);
    // Continue the moving head over exposed ground. Behind a ridge only
    // the connected flood can raise the surface, even in a low basin.
    float exposed=smoothstep(.0,12.,-s);
    waveY=mix(waveY,min(waveY,uTide),exposed);
    float lift=uTide+surge.x-waveY;
    float coverage=smoothstep(.0,.44,lift)*surge.z;
    waveY+=max(.0,lift)*smoothstep(.0,.18,surge.x);
    vBore=surge.yz;
    xz=mix(xz,p,coverage);
    dh=mix(dh,vec2(.13*(billows-.5),-.31*surge.y),coverage);
    energy*=1.-coverage;
  }
  vWorld=vec3(xz.x,waveY,xz.y);
  vNormal=vec3(-dh.x*lod,1.,-dh.y*lod);
  // Project the next crest along the ray to the sun. Near the lip the
  // sun is a finite disk, so the penumbra widens towards the trough.
  float towards=dot(waveVec,uSun.xz);
  float distanceToCrest=mod(-sign(towards)*relative,TAU)/max(.001,abs(towards));
  float delta=A*(1.+.31*shape)-(waveY-uTide)-uSun.y*distanceToCrest;
  float shade=smoothstep(.02,.11+uH*.10+.018*distanceToCrest,delta)
    *smoothstep(.01,.14,abs(towards)/localK);
  vec2 terrainSun=texture2D(uLightField,vWorld.xz/3456.+.5).rg;
  float cloud=cloudTransmission(vWorld);
  float beam=directSun(vWorld)*mix(terrainSun.x,1.,smoothstep(3.,16.,depth));
  float day=smoothstep(.01,.18,uSun.y);
  vExposure=vec3(mix(1.,beam*(1.-.84*shade)*cloud,day),
    mix(1.,terrainSun.y,day*(1.-smoothstep(.2,3.,depth))),cloud);
  vSurf=vec4(ph,k,energy,group);
  vWave=vec4(barrel,clamp(age,-2.,3.),A,cp);
}
`;
const vertex=/* glsl */ `${surfaceField}
uniform vec2 uGridSize;
vec2 gridLocation(){
  vec2 spacing=vec2(24.)*position.y/uGridSize;
  vec2 eye=uAnchor/spacing;
  vec2 cell=floor(eye)+position.xz;
  vec2 r=abs(cell-eye)/uGridSize;
  float morph=smoothstep(.61,.93,max(r.x,r.y));
  // floor(floor(eye)/2) == floor(eye/2), including negative coordinates.
  // Only extra odd vertices move. Matching vertices never move with the eye.
  vec2 world=(cell-morph*mod(cell,2.))*spacing;
  vec2 skirt=step(uGridSize+.5,abs(position.xz));
  return world+skirt*sign(position.xz)*26000.;
}
void main(){
  surfaceAt(gridLocation());
  gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.);
}
`;

const fragment = /* glsl */ `${shared}
${flow}
${coastUV}
${hullContact}
varying vec2 vBore;
varying vec3 vExposure;
uniform float uTurbidity,uCut,uReflect;
${plumeCoordinates}
uniform sampler2D uMirror,uPlume,uDrain;
uniform mat4 uReflectedVP,uBottomVP;
uniform sampler2D uBottomPass;
uniform float uBottomActive;
varying vec3 vWorld,vNormal;
varying vec4 vSurf,vWave;

float fresnel(float v){return .0204+.9796*pow(1.-sat(v),5.);}
vec3 reflectSky(vec3 r) {
  // Use the same moving cloud volume as the sky. A broad reflection
  // needs only the cloud-layer midpoint, not a second ray march.
  float cosine=clamp(r.y,0.,1.);
  vec3 clear=mix(vec3(.785,.9,.96),vec3(.039,.278,.572),pow(cosine,.54));
  float sun=pow(sat(dot(r,uSun)),14.);
  clear+=vec3(.24,.19,.12)*uBeam*sun;
  float altitude=cloudFloor()+.43*cloudSpan();
  vec3 point=cameraPosition+r*(altitude-cameraPosition.y)/max(.14,cosine);
  vec2 density=texture(uVolume,(point-skyFlow())*vec3(.00017,.00024,.00017)).rg;
  float cover=smoothstep(.71,.95,dot(density,vec2(.78,.22))+.54*uLayers.x);
  vec3 reflected=mix(clear,vec3(.84,.9,.96)*(.81+.19*density.y),cover);
  vec3 horizon=skyColor();
  vec3 above=mix(vec3(.035,.087,.16),reflected*vec3(.85,1.06,1.14),uDay);
  vec3 field=mix(horizon,above,smoothstep(.005,.48,r.y)*(1.-.75*overcast()));
  return mix(field,sunset(r)*.89,uGold*(1.-.85*uRain));
}
float ggx(vec3 n,vec3 h,float rough){
  float a=rough*rough;
  float nH=sat(dot(n,h));
  float m=sq(nH)*(a-1.)+1.;
  return a/max(.000001,PI*m*m);
}
void main(){
  vec2 p=vWorld.xz;
  if(uCut>.5 && p.x>0.)discard;
  vec4 bed=texture2D(uTerrain,coastUV(p));
  float shore=bed.x-uLine;
  float D=vWorld.y-bed.y;
  float distanceToEye=length(cameraPosition-vWorld);
  float run=runup(p,bed.x);
  vec4 current=texture2D(uFlow,flowUV(p));
  float coupled=flowAmount(p,max(0.,uTide-bed.y));
  vec2 velocity=clamp(current.yz/max(.06,current.x),vec2(-4.),vec2(4.))*coupled;
  float head=(uTide+uFace*run-bed.y)/max(.03,uFace);
  float tongue=max(head,mix(shore+run,current.x/max(.03,uFace),coupled));
  float apron=(1.-smoothstep(.0,.078,uTide-bed.y))*smoothstep(-2.,-.8,uTide-bed.y)
    *smoothstep(.015,.14,uH)*(1.-smoothstep(2.5,12.,uH))*smoothstep(.68,.95,bed.b);
  D=mix(D,sheetLevel(bed.y,run)-bed.y,apron);
  float edgeWidth=clamp(fwidth(D)*.84,.009,.092);
  if((bed.w>.24&&uNai<.5&&vBore.y<.01) || D<-.048)discard;
  float wind=min(1.,uWind);
  float calm=smoothstep(.0,.23,uH+uWind*.23);
  float light=1.-overcast();
  float shoreZone=(1.-smoothstep(.2,4.7+uH,shore))*smoothstep(-10.-min(uH,5.)*2.,-3.,shore);
  float swash=1.-smoothstep(-.04,.5+min(uH,3.)*.44,tongue);
  vec3 V=normalize(cameraPosition-vWorld);
  vec3 L=normalize(mix(uMoon,uSun,smoothstep(-.075,.0,uSun.y)));
  vec2 drift=uWindDir.xz*uTime*(.16+.63*wind);
  // Independent metric wavelengths and advection speeds preserve texture scale
  // at eye level, in free flight and from the high map handoff.
  vec3 cap0=texture2D(uRipples,(p-drift*2.7)/42.).rgb-.5;
  vec3 cap1=texture2D(uRipples,(p.yx*vec2(-1.,1.)-drift.yx*.9)/11.).rgb-.5;
  vec3 cap2=texture2D(uRipples,(p-drift*.33)/3.41).rgb-.5;
  vec3 cap3=texture2D(uRipples,(p*.26-drift*.03)+cap0.rg*.021).rgb-.5;
  vec2 chop=cap0.xy*1.28+cap1.yx+cap2.xy*.66+cap3.yx*.37;
  float fade=1.-smoothstep(120.,1480.,distanceToEye);
  float ripples=(.083+.132*wind+uRain*.085)*(.14+.86*calm);
  vec2 crossRip=texture2D(uRipples,(p.yx*vec2(.65,1.)-drift.yx*3.1)/95.).rg-.5;
  chop+=crossRip*1.1;
  float waveMotion=smoothstep(.04,1.3,uH);
  float agitation=(.105+.116*wind)*waveMotion;
  vec2 shortWave=texture2D(uRipples,(p+2.7*cap0.xy-drift.yx)/17.2).rg-.5;
  vec2 rip=(chop*ripples+agitation*(1.46*shortWave+cap0.xy+.55*cap1.xy))
        *(.64+.36*fade)*(.32+.68*smoothstep(.0,.55,D));
  // A roughness cascade remains legible between the long swells. Use
  // explicit metric bands to avoid ringing in the displaced mesh.
  vec2 comb=texture2D(uRipples,(p-drift*.28)*.081+vec2(.016,-.023)*uTime+.031*chop).xy-.5;
  vec2 fetch=texture2D(uRipples,mat2(.825,.565,-.565,.825)*(p+drift*.52)/66.).xy-.5;
  rip+=waveMotion*(.093+.084*wind)*(comb+1.24*fetch)*smoothstep(.0,.29,D);
  float roughFlow=min(1.,length(velocity)*.52+current.a*coupled);
  rip+=(cap2.xy+cap1.rg*.44)*roughFlow*.26;
  vec3 N=normalize(vNormal+vec3(rip.x,0.,rip.y));
  vec3 R=reflect(-V,N);
  float NV=sat(dot(N,V));
  float NL=sat(dot(N,L));
  // Preserve the bright, long sky streaks on the backs of short waves.
  float spec=fresnel(NV);
  float offshoreChop=smoothstep(1.6,6.,D)*calm*(1.-smoothstep(150.,740.,distanceToEye));
  float edge=smoothstep(.0,.38,D);
  float sheen=smoothstep(0.,.085,D);
  vec3 sky=reflectSky(R);
  vec4 projected=uReflectedVP*vec4(vWorld.x,uTide,vWorld.z,1.);
  vec2 reflUV=projected.xy/max(.001,projected.w)*.5+.5;
  float roughSea=sat(.87*smoothstep(.03,.85,uH)+.75*wind+.46*roughFlow+.52*uRain);
  reflUV+=clamp(N.xz+cap0.xy*.092,vec2(-.49),vec2(.49))*vec2(.092,.23);
  float reflectionBlur=.81+2.35*roughSea+1.2*roughFlow;
  vec4 mirror=textureLod(uMirror,reflUV,reflectionBlur);
  vec2 margin=min(reflUV,1.-reflUV);
  float reflected=mirror.a*smoothstep(0.,.02,min(margin.x,margin.y))*uReflect;
  sky=mix(sky,mirror.rgb*.90,reflected*(1.-.84*roughSea));

  float textureA=texture2D(uFoam,p*.005).r;
  float textureB=texture2D(uFoam,p*.017).r;
  float mottling=(textureA-.5)*.51+(textureB-.5)*.24;
  float reef=1.-smoothstep(-.75,-.1,bed.w);
  // Beer–Lambert optical path to the sand, with coloured attenuation and
  // additional transmitted light through the sun-facing side of a crest.
  vec3 ray=refract(-V,N,1./1.333);
  float metres=max(.0,D)/max(.22,-ray.y);
  vec2 floorUV=p+ray.xz*min(10.,metres);
  float under=max(.0,vWorld.y-texture2D(uTerrain,coastUV(floorUV)).g);
  metres=mix(metres,under/max(.25,-ray.y),.82);
  floorUV=p+ray.xz*min(12.,metres);
  float scattered=smoothstep(.55,1.65,uH)*smoothstep(.32,1.4,D);
  float path=metres*(.68+uTurbidity*1.14+.09*roughFlow+.56*scattered);
  float streak=texture2D(uSurface,floorUV/17.).r;
  float grit=texture2D(uSurface,floorUV/2.5).r;
  // Stable rippled sand and scattered gravel are sampled on the refracted
  // floor intersection, so they remain in place when a crest crosses them.
  float grit2=texture2D(uSurface,floorUV*.89).r;
  float dunes=texture2D(uSurface,floorUV/6.28).r;
  float ridgePhase=dot(floorUV,vec2(4.1,14.7))+8.5*noise(floorUV*.38)+2.6*noise(floorUV*1.51)
    +3.14*sin(floorUV.x*.66+floorUV.y*.27);
  float resolve=1.-smoothstep(.35,2.1,fwidth(ridgePhase));
  float corrugation=.68*sin(ridgePhase)+.32*sin(2.*ridgePhase+.8);
  float gravelField=texture2D(uSurface,floorUV*.355).r;
  float wetBed=smoothstep(.09,.43,D);
  float beds=wetBed*reef;
  vec3 floorColor=uSand*(.38+.47*streak+.22*grit+.25*dunes+.1*grit2+.19*mottling);
  floorColor*=1.+wetBed*(.066*corrugation*resolve*smoothstep(.15,.55,noise(floorUV*.31))+.19*(dunes-.5));
  floorColor=mix(floorColor,vec3(.24,.276,.23)*(.23+2.2*gravelField),beds);
  floorColor*=1.-reef*.14;
  if(uBottomActive>.001&&D<8.){
    vec4 projectedBottom=uBottomVP*vec4(floorUV,vWorld.y-under,1.).xzyw;
    vec2 uv=projectedBottom.xy/max(.001,projectedBottom.w)*.5+.5;
    vec4 packedBed=texture2D(uBottomPass,uv);
    float valid=smoothstep(.0,.14,min(min(uv.x,uv.y),min(1.-uv.x,1.-uv.y)));
    vec3 seabed=packedBed.rgb/max(.3,lightColor().g);
    float darkRock=1.-smoothstep(.27,.58,seabed.g);
    floorColor=mix(floorColor,seabed,uBottomActive*(1.-smoothstep(5.,8.,D))*valid*smoothstep(.88,.995,packedBed.a)*(.085+.846*darkRock)*smoothstep(.035,.25,V.y));
  }
  float caustic=0.;
  if(uQuality>.5 && path<4.){
    float ca=texture2D(uRipples,(floorUV+rip+uTime*.13)*.21).b;
    float cb=texture2D(uRipples,(floorUV.yx-rip-uTime*.12)*.193).b;
    caustic=.16*pow(max(0.,1.-abs(ca+cb-1.)*4.8),3.)*smoothstep(.12,.6,path)
      *(1.-smoothstep(.6,3.8,path))*light*max(.0,L.y)*calm;
  }

  float deep=1.-exp(-path*(.185+.038*mottling));
  vec3 blue=mix(vec3(.022,.243,.329),vec3(.032,.132,.247),smoothstep(6.,28.,D));
  vec3 shallow=mix(vec3(.077,.523,.48),vec3(.251,.456,.415),uTurbidity);
  vec3 water=mix(shallow,blue,deep);
  water*=1.+mottling*.46+(cap0.b+cap1.b)*.058;
  water+=vec3(.045,.065,.074)*dot(N.xz,vec2(.6,.8))*2.2;
  float turb=smoothstep(.06,.41,uH)*smoothstep(.0,.5,D);
  float nearSurf=1.-smoothstep(.92,1.75,D/uDb);
  water=mix(water,vec3(.38,.655,.555),.27*turb*nearSurf);
  vec3 transmission=exp(-path*vec3(.788,.313,.271));
  // Suspend sand where a breaker and backwash disturb the bed. The
  // advected tracer follows the wash and decays between sets.
  vec2 fluidUV=plumeUV(p+.28*chop-.38*velocity);
  vec3 history=texture2D(uPlume,fluidUV).rgb*inPlume(fluidUV);
  float silt=history.r*smoothstep(.0,.28,D);
  transmission*=exp(-silt*(1.7+3.8*min(2.7,path)));
  vec3 sandCloud=mix(vec3(.341,.472,.411),vec3(.641,.492,.326),sat(.23+.61*history.b+.18*roughFlow));
  water=mix(water,sandCloud,silt*.78);
  water=mix(water,floorColor+caustic*(1.-silt),transmission);
  float crest=sat((vWorld.y-uTide)/max(.15,uH*.4))*(1.-smoothstep(110.,680.,distanceToEye));
  float forward=pow(sat(dot(normalize(vec3(-L.x,.36,-L.z)),V)),3.);
  float scatter=crest*(.33+forward*.67)*edge;
  water+=vec3(.018,.125,.09)*scatter*(.39+light*.41);
  float openSky=vExposure.y;
  float sunlight=vExposure.x;
  float directMix=smoothstep(.02,.43,uBeam)*uDay;
  // Cool skylight still reaches the trough. Transmitted sunlight passes
  // through thin crests and is absorbed rapidly in the body of the wave.
  vec3 ambient=mix(vec3(.64,.77,.89),vec3(1.),openSky);
  vec3 beamColor=mix(vec3(.62,.75,.86),vec3(1.055,1.027,.966),sunlight);
  water*=mix(ambient,beamColor,directMix);
  water+=vec3(.012,.139,.118)*pow(crest,2.)*forward*clearSun()*uDay*edge*sunlight;
  water*=.80+.23*NL+.33*dot(N.xz,V.xz);
  float faceShade=pow(max(0.,cos(vSurf.x+.65)),4.);
  water*=1.-faceShade*.24*turb*(1.-smoothstep(60.,285.,distanceToEye));
  float steepFace=smoothstep(.137,.66,length(vNormal.xz))*smoothstep(.2,.82,uH);
  float openFace=vWave.x*steepFace*(1.-smoothstep(.61,1.29,vWave.y));
  // Once a wave stands up, a horizontal texture collapses to a streak.
  // Advect entrained air up the face in a separate vertical tangent frame.
  float laceFace=0.;
  float wallDepth=sat(.5+(vWorld.y-uTide)/max(.15,uH));
  vec2 faceUV=vec2(p.x+.12*p.y,vWorld.y-.28*p.y)-vec2(.21,1.13)*uTime;
  vec2 dx=dFdx(faceUV),dy=dFdy(faceUV);
  if(steepFace>.001){
    vec3 stream=textureGrad(uFoam,faceUV*vec2(.11,.055),dx*vec2(.11,.055),dy*vec2(.11,.055)).rgb;
    vec2 freq=vec2(.43,.19);
    float lace=textureGrad(uLace,(faceUV+.71*stream.rg)*freq,dx*freq,dy*freq).r;
    float veins=smoothstep(.19,.62,lace*.71+.41*stream.r-.14);
    laceFace=veins*steepFace*(.27+.66*crest);
    vec3 trough=mix(vec3(.015,.102,.164),vec3(.035,.417,.438),wallDepth);
    trough*=.72+.33*NL+.54*(stream.r-.41)+.29*(stream.g-.46);
    water=mix(water,trough,steepFace*.68);
    water+=vec3(.057,.118,.141)*laceFace;
  }
  water+=vec3(.025,.161,.127)*steepFace*crest*(.32+.54*forward)*uDay;
  float glimmerFace=sat(.46+1.62*dot(N.xz,V.xz)+.56*cap0.y+.43*cap1.x);
  water=mix(water,vec3(.034,.191,.247)+vec3(.049,.228,.191)*crest*(.47+.53*NL)+.083*glimmerFace,
    openFace*.47*(1.-smoothstep(9.,44.,distanceToEye)));
  water*=1.-.18*smoothstep(.75,1.,vWave.w)*vSurf.z;
  water*=lightColor();
  float facet=dot(N.xz,V.xz);
  water*=1.+offshoreChop*clamp(.28*facet+.16*(NL-.6),-.24,.28);
  vec3 color=mix(water,sky,min(.96,spec*(.86-.31*roughSea+.24*offshoreChop)+.011));
  vec3 halfVector=normalize(V+L);
  // One energy-limited solar reflection. On a near-vertical view only a
  // small fraction of incident radiance reflects from a dielectric interface.
  float grazing=pow(1.-sat(V.y),2.);
  float projection=sat(dot(R,L));
  float direct=vExposure.x*(.18+.82*clearSun())*(uDay+.09*uIllum*(1.-uDay))*smoothstep(-.04,.08,L.y);
  float radiance=ggx(N,halfVector,.042+wind*.056+.12*smoothstep(36.,188.,distanceToEye));
  float glint=(1.-exp(-.009*radiance))*(.23+.61*grazing+.26*offshoreChop);
  float halo=pow(projection,42.)*(.027+.073*grazing+.097*offshoreChop);
  vec3 solar=mix(vec3(1.,.992,.922),vec3(1.,.626,.31),uGold);
  color+=solar*(glint+halo)*direct*(.46+.54*edge);
  float glitter=pow(sat(dot(normalize(R.xz),normalize(uSun.xz))),190.)*exp(-abs(R.y-uSun.y)*7.);
  color+=uGold*clearSun()*vec3(1.,.58,.184)*glitter*(.096+smoothstep(.76,.994,dot(R,uSun))*.46);

  // A crest drives a breaking lip and a turbulent wake, expressed in metres
  // behind the moving front. Dissipation and advection have independent scales.
  float energy=vSurf.z*(1.-smoothstep(350.,1400.,distanceToEye));
  float klocal=max(.01,vSurf.y);
  float size=clamp(uH,.2,7.5);
  float fizz=0.;
  float airborne=0.;
  if(uH>.035 && ((shore>-9.-min(6.,uH)*2. && (D<8. || energy>.002 || wind>.71)) || vBore.y>.001)){
    vec2 warp=texture2D(uFoam,p*.018+vec2(-.003,.009)*uTime).rg;
    vec2 along=vec2(p.x,p.y-uTime*(.12+.32*wind))-.245*velocity+vec2(.24,-.26)*cap0.rg + 1.64*warp;
    along=mat2(.973,.231,-.231,.973)*along;
    vec3 sheet=texture2D(uFoam,along/vec2(10.2,6.85)).rgb;
    vec3 fragment=texture2D(uFoam,(along.yx+vec2(.09,-.12)*uTime+.24*sheet.rg)/3.75).rgb;
    sheet=mix(sheet,texture2D(uFoam,mat2(.48,.877,-.877,.48)*along*.074).rgb,.42);
    vec3 bubbles=texture2D(uFoam,(p-.08*drift+.11*fragment.rg)*1.23).rgb;
    // Two scales of aerated spume follow the advected sheet. Re-sample
    // counterflowing material with different phases to avoid texture locking.
    vec2 airUV=mat2(.912,.41,-.41,.912)*(p-.18*velocity)+warp*.51;
    float tendrils=texture2D(uLace,(airUV+vec2(.01,-.28)*uTime+.11*cap1.rg)/vec2(6.6,4.35)).r;
    float fizzMask=texture2D(uLace,(p.yx*vec2(-1.,1.)+.084*velocity.yx-.12*drift.yx+.27*cap0.xy)/2.05).g;
    float spume=sat(tendrils+.59*fizzMask);
    float pattern=.41*sheet.r+.32*fragment.r+.17*bubbles.b+.10*fragment.g;
    float broken=textureB*.27+pattern*.72;
    float ragged=texture2D(uLace,vec2(p.x*.115,p.y*.19-uTime*.095)+.24*sheet.rg).r;
    float phase=vSurf.x+klocal*size*((sheet.r-.5)*1.46+(fragment.r-.5)*.66+(ragged-.4)*.43);
    float cut=smoothstep(.27,.75,.48*sheet.r+.39*fragment.g+.28*ragged+.14*bubbles.b);
    float behind=(fract(phase/TAU+.265)-.265)*TAU/klocal;
    float lead=smoothstep(-.67*size-.22,-.12*size,behind);
    float wake=lead*exp(-max(behind,0.)/(1.1+size*2.24));
    wake*=1.-smoothstep(3.2,4.56,behind*klocal);
    float wall=lead*(1.-smoothstep(.04,.45+size*.47,behind));
    float onset=smoothstep(.058,.83,energy*clamp(vSurf.w,.2,1.4)+(.5-textureA)*.47);
    float field=smoothstep(.27,.96,vSurf.w);
    onset*=field;
    onset*=.38+.69*cut;
    onset*=1.-.18*coupled;
    onset*=smoothstep(.0,.14,energy);
    float cover=onset*(.65*wake+.39*wall);
    cover+=onset*.28*exp(-abs(behind)/max(.21,size*.39));
    float trail=smoothstep(.54,.77,pattern+.42*cover+.16*sheet.g+.09*fragment.g);
    trail*=sat(wake*2.7+.19)*onset;
    float foam=cover*(.28+.43*spume)+trail*(.15+.46*spume)+fragment.g*wake*onset*.25;
    float swirls=smoothstep(.48,.69,.61*sheet.r+.18*fragment.r+.16*sheet.g+.3*fragment.g+.1*bubbles.b);
    foam+=swirls*(.13+.42*wake)*onset;
    foam+=onset*spume*(.17+.77*wake);
    foam+=onset*clamp((textureA-.5)*.8,-.12,.25);
    foam+=onset*(.17*pattern+.19*bubbles.g)*nearSurf;
    float age=1.-smoothstep(.0,3.8+size*2.,abs(tongue));
    float lace=smoothstep(.56,.78,pattern+.235*sheet.g+.15*fragment.g+.22*age);
    float rush=(.08+.31*lace+.59*spume)*age+swash*(.37+.4*fragment.r);
    vec2 drainUV=p/drainSpan()+.5;
    vec3 memory=texture2D(uDrain,drainUV).rgb;
    float local=smoothstep(.0,.065,min(min(drainUV.x,drainUV.y),min(1.-drainUV.x,1.-drainUV.y)));
    rush+=memory.r*local*(.21+lace*.54);
    foam+=memory.r*local*pattern*uBackwash*max(.0,1.-shore*.084);
    foam=max(foam,rush*shoreZone*smoothstep(.045,.36,uH)*(.46+.49*cut));
    float backwash=smoothstep(.34,.88,wind)*smoothstep(.54,.91,broken)*smoothstep(.34,.95,crest);
    float reefFoam=smoothstep(.5,.91,broken)*reef*crest;
    foam+=.65*backwash+.57*reefFoam;
    float air=max(current.a*coupled,history.g);
    float web=smoothstep(.46,.94,pattern+.5*air+.18*sheet.g-.36+.11*roughFlow);
    float strips=smoothstep(.28,.96,.54*pattern+.91*spume+.38*air);
    float churn=sat(air*(.07+.28*air+.21*pattern)+web*.33+.14*air*swirls+strips*air*.72);
    churn+=min(1.,air*3.1)*pow(spume,.68)*.36;
    float wash=exp(-max(.0,shore)/(2.3+min(4.5,uH)*4.7))*smoothstep(-6.,-1.,shore);
    float bubblesLeft=wash*(.10+.47*spume+.14*pattern)*smoothstep(.06,.68,uH);
    float roller=lead*exp(-max(.0,behind)/(.31+.76*size))*onset;
    foam=max(foam,churn*coupled*(.46+.47*cut));
    foam+=history.g*(.17+.54*spume+.18*pattern);
    foam+=bubblesLeft+roller*(.13+.47*pattern)+.11*memory.r*local;
    float frayed=texture2D(uLace,(p+.17*sheet.rg)/vec2(1.73,1.02)-drift*.035).r;
    foam+=smoothstep(.02,.4,uH)*(1.-smoothstep(.012,.148+.088*frayed,D))*(.19+.93*frayed);
    foam=max(foam,coupled*(1.-smoothstep(.018,.134,current.x))*(.27+.62*spume)*smoothstep(.0,.26,uH));
    float droplets=1.-smoothstep(.0,.062,max(0.,-D));
    float carriedAir=sat(air+memory.r*local);
    fizz=sat(foam*(.8+.41*bubbles.b)*droplets*(.24+.76*max(field,carriedAir)));
    // Entrained foam starts after the jet hits. Leave an unbroken wall
    // underneath the projecting lip while keeping aerated streaks above it.
    float wallShade=steepFace*smoothstep(-1.4,-.17,sin(vSurf.x))*(1.-smoothstep(-.13,.14,sin(vSurf.x)));
    fizz*=1.-max(openFace,.76*wallShade)*(.91-.17*ragged);
    fizz+=laceFace*(.22+.43*sat(vWave.y))*smoothstep(.02,.54,energy+vWave.x*.38);
    if(vBore.y>.001){
      float crestFoam=vBore.x*(.47+.61*spume+.38*pattern);
      float streaks=texture2D(uLace,(p+warp*2.7-vec2(.5,5.3)*uTime)/vec2(11.,23.)).r;
      float muddy=vBore.y*smoothstep(-9.,32.,-shore);
      color=mix(color,vec3(.39,.362,.28)*lightColor(),muddy*(.44+.38*sheet.r));
      fizz=max(fizz,crestFoam+vBore.y*(.46*streaks+.39*swirls+.13*spume));
    }
    airborne=wall*onset;
    float airShade=.17*smoothstep(.0,.7,spume)+.36*(bubbles.b-.5);
    float selfShade=.38+.142*fragment.r+.117*sheet.r+.148*bubbles.b+.143*NL+airShade;
    selfShade*=.86+.15*smoothstep(-.25,.25,behind);
    vec3 surfaceFoam=mix(vec3(.48,.648,.66),vec3(.986,.989,.96),smoothstep(.42,.99,selfShade))*lightColor();
    surfaceFoam+=.046*airborne*uDay;
    surfaceFoam+=vec3(.016,.047,.061)*(1.-smoothstep(.1,.4,fizz));
    vec3 slopes=texture2D(uRipples,airUV*.44+.047*uTime).rgb-.5;
    vec3 foamN=normalize(N+vec3(slopes.x,0.,slopes.y)*1.43);
    float sideLight=dot(foamN,L);
    // Foam retains sky fill in shadow. Direct light follows the macro
    // normal, while bubbles catch a narrower, cooler rim at grazing angles.
    float lit=sat(.22+.89*sideLight*sunlight);
    float occluded=sat(.72*(1.-crest)*nearSurf+.42*steepFace*(1.-NL));
    surfaceFoam*=mix(vec3(.64,.76,.82),vec3(1.,.992,.959),lit);
    surfaceFoam*=(.87+.09*spume+.068*cut)*(1.-.18*occluded*light);
    surfaceFoam+=vec3(.034,.051,.056)*crest*grazing*uDay;
    surfaceFoam+=uGold*vec3(.34,.198,.087)*(.56+.44*sideLight);
    color=mix(color,surfaceFoam,smoothstep(.0,.97,fizz));
    color+=vec3(.13,.2,.205)*wash*spume*.52*uDay;
  }
  color=mix(floorColor*lightColor()*.79,color,sheen+.9*(1.-sheen)*fizz);
  if(uNai>.5){
    float basin=smoothstep(6.,72.,-bed.r);
    float offBank=smoothstep(.01,.58,D);
    vec3 stream=mix(vec3(.48,.625,.56),vec3(.11,.321,.299),offBank);
    stream*=.931+.19*cap1.r+.12*chop.x;
    color=mix(color,mix(stream*lightColor(),sky,.047+.78*spec),basin*offBank*(1.-vBore.y));
  }
  color=applyHullContact(color,p,cap0.r,cap1.g);
  float farSea=smoothstep(480.,2800.,distanceToEye);
  color=mix(color,vec3(.055,.242,.337)*lightColor()+skyColor()*.24,farSea*.64);
  // The wide map handoff below uses uLocal. Leave uAtlas for land so
  // terrain and wave shadows fit within a 16-sampler WebGL2 material.
  color=mix(color,tonemap(color),.21)*mix(.58+.42*vExposure.z,vExposure.z,.58);
  color=atmosphere(color,distanceToEye*.55);
  color=mix(color,skyColor(),smoothstep(5400.,12800.,distanceToEye));
  float softEdge=smoothstep(.001,.026+edgeWidth,D+(.5-texture2D(uLace,p*.74+cap0.xy*.19).r)*.017);
  gl_FragColor=vec4(skyPass(color,vWorld),softEdge);
}
`;

// Hide expensive sky and terrain shading beneath opaque water. The shallow
// edge still blends against real sand, and the cutaway keeps its open side.
export function waterDepth(uniforms:Uniforms, geometry:THREE.BufferGeometry){
  const material=new THREE.ShaderMaterial({
    uniforms,vertexShader:vertex,side:THREE.DoubleSide,colorWrite:false,
    polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1,
    fragmentShader:`uniform float uCut,uNai;
      uniform sampler2D uTerrain;
      varying vec2 vBore;
      ${coastUV}
      varying vec3 vWorld;
      void main(){
        vec4 bed=texture2D(uTerrain,coastUV(vWorld.xz));
        if((uCut>.5 && vWorld.x>0.)||(bed.w>.24 && uNai<.5 && vBore.y<.01)||vWorld.y-bed.y<.18)discard;
        gl_FragColor=vec4(0.);
      }`,
  });
  const mesh=new THREE.Mesh(geometry,material);
  mesh.layers.set(2);
  mesh.frustumCulled=false;
  mesh.renderOrder=-2;
  return mesh;
}

export function waterMesh(uniforms:Uniforms, nx:number,nz:number){
  const mat = new THREE.ShaderMaterial({uniforms,vertexShader:vertex,fragmentShader:fragment,
    side:THREE.DoubleSide,transparent:true,depthWrite:true,forceSinglePass:true});
  const mesh = new THREE.Mesh(gridMesh(nx,nz),mat);
  mesh.frustumCulled=false;
  mesh.renderOrder=2;
  return mesh;
}
