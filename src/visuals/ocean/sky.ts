import * as THREE from 'three';
import { atmosphere, atmosphericField, skyVolume } from './atmosphere';
import { computeSolarPosition } from '../../engine/physics';
import type { BeachHourForecast, BeachProfile } from '../../types/waves';
import { clamp, RAD, smooth } from './waveTrain';

export type Uniforms = Record<string, THREE.IUniform>;

// Low-order lunar ephemeris for the night sky. Greenwich sidereal angle and
// ecliptic to equatorial conversion are in UTC, independent of browser timezone.
export function moonPosition(date: string, beach: BeachProfile) {
  const d = Date.parse(date) / 86400000 - 10957.5;
  const L = (218.316 + 13.176396*d)*RAD;
  const M = (134.963 + 13.064993*d)*RAD;
  const F = (93.272 + 13.22935*d)*RAD;
  const lon = L + 6.289*RAD*Math.sin(M);
  const lat = 5.128*RAD*Math.sin(F);
  const tilt = 23.439*RAD;
  const ra = Math.atan2(Math.sin(lon)*Math.cos(tilt)-Math.tan(lat)*Math.sin(tilt),Math.cos(lon));
  const dec = Math.asin(Math.sin(lat)*Math.cos(tilt)+Math.cos(lat)*Math.sin(tilt)*Math.sin(lon));
  const HA = (280.460618+360.98564737*d+beach.lon)*RAD-ra;
  const b = beach.lat*RAD;
  const elevation = Math.asin(Math.sin(b)*Math.sin(dec)+Math.cos(b)*Math.cos(dec)*Math.cos(HA));
  const azimuth = Math.PI+Math.atan2(Math.sin(HA),Math.cos(HA)*Math.sin(b)-Math.tan(dec)*Math.cos(b));
  const phase = .5-.5*Math.cos(lon - (280.46+.98564736*d)*RAD);
  return {elevation,azimuth,phase};
}

export function lighting(beach:BeachProfile, forecast:BeachHourForecast) {
  const sun = computeSolarPosition(beach.lat,beach.lon,forecast.timeIso);
  const moon = moonPosition(forecast.timeIso,beach);
  const dir = (el:number,az:number) => {
    const rel=az-beach.facingDeg*RAD;
    return new THREE.Vector3(Math.sin(rel)*Math.cos(el),Math.sin(el),-Math.cos(rel)*Math.cos(el));
  };
  const r=forecast.raw;
  const wind=(az:number|undefined,speed:number|undefined,ratio:number)=>{
    const heading=az??r.cloudDirectionDeg??r.windDirectionDeg;
    const kmh=speed??(r.cloudSpeedKmh??r.windSpeedKmh*1.35)*ratio;
    return dir(0,(heading+180)*RAD).multiplyScalar(clamp(kmh/3.6,0,86));
  };
  return {
    ...atmosphere(forecast,sun.elevationDeg*RAD),
    uCloudWind:wind(r.cloudDirectionDeg,r.cloudSpeedKmh,1),
    uMidWind:wind(r.cloudMidDirectionDeg,r.cloudMidSpeedKmh,1.52),
    uHighWind:wind(r.cloudHighDirectionDeg,r.cloudHighSpeedKmh,2.4),
    uSun:dir(sun.elevationDeg*RAD,sun.azimuthDeg*RAD),
    uMoon:dir(moon.elevation,moon.azimuth),
    uIllum:moon.phase,
    // Photopic adaptation continues below the geometric horizon.
    uDay:smooth(-9,2.4,sun.elevationDeg),
    uGold:smooth(-10,-.6,sun.elevationDeg)*(1-smooth(2,17,sun.elevationDeg)),
    uCloud:clamp(forecast.raw.cloudCoverPct/100,0,1),
    uRain:clamp(forecast.raw.precipitationMm/12,0,1),
    uWind:clamp(forecast.raw.windSpeedKmh/36,0,3.2),
    uWindDir:dir(0,(forecast.raw.windDirectionDeg+180)*RAD),
  };
}

export const shared = /* glsl */ `
uniform float uTime,uDay,uGold,uCloud,uRain,uWind,uIllum,uTide,uH,uClock,uLine,uKx,uBreak,uDb;
uniform float uOmega,uFace,uBackwash,uExtreme,uTsunami;
vec2 drainSpan(){return mix(vec2(360.,126.),vec2(740.,612.),uTsunami);}
uniform float uBreakTime,uPeelSpeed,uFallTime,uRunHeight,uRunReach,uEntrySpeed;
uniform float uRange,uAtlasMix,uFacing,uQuality,uNai;
uniform vec3 uSun,uWindDir,uMoon,uSand;
uniform vec4 uAtlasRect;
uniform sampler2D uLocal;
uniform vec2 uSpan;
uniform sampler2D uSky,uRipples,uFoam,uLace,uTerrain,uAtlas,uSurface,uRoad;
const float TAU = 6.28318530718;
const float PI = 3.14159265359;
float sat(float v){return clamp(v,0.,1.);}
float sq(float v){return v*v;}
float hash(vec2 p){
  vec3 p3=fract(p.xyx*.1031);p3+=dot(p3,p3.yzx+33.33);
  return fract((p3.x+p3.y)*p3.z);
}
float noise(vec2 p) {
  vec2 i=floor(p);vec2 f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.)),f.x),f.y);
}
${atmosphericField}
float overcast(){return sat(.67*uRain+.57*smoothstep(.29,.98,uCloud)+.34*(1.-uBeam));}
float clearSun(){
  return (1.-.94*uRain)*(1.-.78*max(uLayers.x,uLayers.y))*(1.-.13*uLayers.z);
}
vec3 sunset(vec3 direction){
  float y=max(.0,direction.y);
  vec3 ray=normalize(uSun);
  float heading=max(.0,dot(normalize(direction.xz+vec2(.0001)),normalize(ray.xz+vec2(.0001))));
  float lit=pow(heading,2.);
  vec3 top=vec3(.143,.267,.50);
  vec3 afterglow=mix(vec3(.94,.555,.516),vec3(1.,.52,.146),lit);
  vec3 lower=mix(vec3(.975,.67,.59),vec3(1.,.786,.37),lit);
  vec3 field=mix(lower,afterglow,smoothstep(.0,.105,y));
  field=mix(field,top,1.-exp(-pow(y*4.,1.4)));
  return field+vec3(1.,.51,.13)*pow(max(.0,dot(direction,ray)),21.)*.46;
}
vec3 skyColor(){
  vec3 day=mix(vec3(.71,.854,.912),vec3(.99,.702,.445),uGold);
  return mix(vec3(.065,.13,.205)+.06*uIllum,mix(day,vec3(.61,.67,.705),overcast()),max(uDay,.85*uGold));
}
vec3 lightColor(){
  vec3 direct=mix(vec3(1.,.992,.96),vec3(1.26,.905,.69),uGold);
  vec3 dusk=vec3(.225,.314,.466)+vec3(.12,.134,.15)*uIllum*max(uMoon.y,0.);
  vec3 bounced=vec3(.46,.538,.62)+vec3(.19,.178,.168)*uSoft;
  vec3 radiance=mix(bounced,direct,clamp(.19+uBeam*.84+uGold*.43,.0,1.));
  radiance*=1.-.24*uRain;
  return mix(dusk,radiance,max(uDay,.89*uGold));
}
vec3 atmosphere(vec3 c, float dist) {
  float density=clamp(.63*uAir+.000085+.00035*uRain,.00013,.0021);
  float trans=exp(-dist*density);
  return mix(skyColor(),c,trans);
}
float frontOffset(float x){
  return .81*sin(x*.019)+.317*sin(x*.053+1.7+uTime*.072)
    +.106*sin(x*.121-.115*uTime)+.035*sin(x*.218+.16*uTime+.7);
}
float crestSlope(float x){
  return .01539*cos(.019*x)+.016801*cos(.053*x+1.7+uTime*.072)
    +.012826*cos(.121*x-.115*uTime)+.00763*cos(.218*x+.16*uTime+.7);
}
float crestGain(float x){
  return 1.+.17*sin(.083*x-.23*uTime+1.1)+.095*cos(.151*x+.177*uTime)
    +.039*sin(.255*x-.19*uTime+.6);
}
// Map a weak phase perturbation to adjacent spectral periods. It varies in
// time only, so the spatial integral remains monotonic and fronts cannot stall.
float residualPhase(float t){
  return .69*sin(.117*t)+.43*sin(.081*t+.4)-.16745;
}
float boundShape(float ph,float breaking){
  float a=ph-.46*breaking*(1.-cos(ph));
  return cos(a)+breaking*(.266*cos(2.*a)+.048*cos(3.*a));
}
float waveSet(float t,float x){
  float e=.791+.317*cos(.076*t+.023*x)+.215*cos(.049*t-1.42-.031*x)
    +.153*cos(.156*t+1.9+.052*x)+.137*sin(.109*t+.76-.013*x);
  float beat=.5+.5*cos(.149*t-.017*x+.49*sin(.056*t-.018*x)-3.18);
  float reinforcement=sq(sq(sq(sq(beat))));
  return mix(clamp(e*(.86+.92*reinforcement),.27,2.1),.96+.12*cos(t*.067),uExtreme);
}
float arrivalOffset(float z,float d){
  return min(.14,1.35*sq(uOmega)/9.80665)*clamp(-z-d,-192.,192.)*
    (1.-smoothstep(78.,395.,d))*(1.-smoothstep(2.5,12.,uH));
}
float breakingAge(float x,float phase,float relative,float group,float depth){
  float since=uBreakTime-(phase-relative)/uOmega;
  float t=uTime-since;
  float duration=max(.001,min(2.85,.56*uBreakTime));
  float incidence=asin(clamp(uKx*9.80665/sq(uOmega),-.99,.99));
  float delay=duration*(.83*sin(x/(uPeelSpeed*duration)+.132*t+incidence*1.7)+.17*sin(.109*x-.072*t));
  float threshold=(1.-group)*min(uBreakTime*.88,4.3);
  float elapsed=(since-delay-threshold)/uFallTime;
  float depthStage=(1.11-depth/(uDb*max(.27,group)))*3.54;
  return clamp(elapsed,depthStage-.95,depthStage+.83);
}
// Shallow bore has a rapid uprush and a longer draining tail. The
// kinematic cap supplements, rather than replaces, resolved horizontal flux.
float beachIntegral(float z){
  return .5*(z+sqrt(z*z+2.25));
}
// Same vertical datum and profile as bedElevation in waveTrain.ts.
float beachElevation(float d){
  if(uNai>.5){
    return -.060*d-.188*(beachIntegral(d+8.)-beachIntegral(8.))
      +.226*(beachIntegral(d-2.6)-beachIntegral(-2.6))
      -.037*(beachIntegral(d-47.)-beachIntegral(-47.));
  }
  float slope=max(.072,uRange*1.24);
  if(d<.0)return -slope*d;
  return -uRange*d-(slope-uRange)*13.*(1.-exp(-d/13.));
}
float runup(vec2 p,float d){
  if(uH<.001)return 0.;
  float storm=smoothstep(2.5,12.,uH);
  float t=uClock+uKx*p.x+frontOffset(p.x)*(1.-storm)+arrivalOffset(p.y,d);
  float lead=clamp(.14+.24*uFallTime,.16,.68);
  float arrival=fract((t+lead*uOmega)/TAU)*TAU/uOmega;
  // A single incoming wave supplies the impulse for the entire uprush.
  // Sampling the group anew during the climb would slow it mid-flight.
  float eventTime=uTime+lead-arrival;
  float group=waveSet(eventTime,p.x)*mix(crestGain(p.x),1.,storm);
  float strength=clamp(group,.32,1.58);
  float entry=uEntrySpeed*sqrt(strength);
  float duration=clamp(2.*uRunReach*strength/max(.02,entry),.42,TAU/uOmega*.27);
  float reach=min(uRunReach*strength,.5*entry*duration);
  float progress=arrival/duration;
  float up=1.-sq(1.-min(progress,1.));
  float drain=min(TAU/uOmega*.68,2.4*duration+.46);
  float down=1.-smoothstep(duration,duration+drain,arrival);
  float excursion=reach*(up*down-.055*(1.-up*down));
  float rise=beachElevation(uLine-excursion)-uTide;
  float oscillation=.009*sin(p.x*.64+.32*uTime)+.014*cos(.29*p.x+sin(uTime*.72+p.x*.18));
  return (clamp(rise,-.2*uRunHeight,1.58*uRunHeight)+oscillation*min(1.,uH*3.)*min(1.,uFace*9.))/max(.02,uFace);
}
float sheetLevel(float terrain,float run){
  float rise=run*uFace;
  float head=rise+uTide-terrain;
  float swash=max(.014,min(.24,.12*uH+.035));
  float coat=min(swash,max(.0,head)*.62);
  float advance=smoothstep(-.02,.075,head);
  return min(uTide+max(.0,rise),terrain+coat-.013*(1.-advance));
}
vec2 localUV(vec2 p){
  float c=cos(uFacing),s=sin(uFacing);
  return .5+vec2(p.x*c-p.y*s,-p.x*s-p.y*c)/uSpan;
}
vec3 skyPass(vec3 color,vec3 world){
  if(cameraPosition.y<370.)return color;
  vec2 uv=localUV(world.xz);
  vec4 photo=texture2D(uLocal,uv);
  float fromSpace=smoothstep(370.,1780.,cameraPosition.y);
  float range=1.-smoothstep(.41,.5,max(abs(uv.x-.5),abs(uv.y-.5)));
  return mix(color,photo.rgb,range*fromSpace*photo.a*.96);
}
vec2 atlasUV(vec2 p) {
  float c=cos(uFacing),s=sin(uFacing);
  return uAtlasRect.xy+vec2(p.x*c-p.y*s,-p.x*s-p.y*c)*uAtlasRect.zw;
}
float atlasWeight(vec2 uv) {
  vec2 a=min(uv,1.-uv);
  return smoothstep(.001,.08,min(a.x,a.y))*uAtlasMix;
}
vec3 tonemap(vec3 x) {
  // ACES fit, input and output of the material pipeline are display-referred.
  vec3 v=x*x*.63;
  return sqrt(clamp((v*(2.51*v+.03))/(v*(2.43*v+.59)+.14),0.,1.));
}
`;

export function skyDome(uniforms: Uniforms) {
  const material = new THREE.ShaderMaterial({
    uniforms,depthTest:true,depthWrite:false,side:THREE.BackSide,
    vertexShader: `
      varying vec3 vDirection;
      void main(){
        vDirection=position;
        vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
        gl_Position=p.xyww;
      }
    `,
    fragmentShader: `${shared}
      ${skyVolume}
      varying vec3 vDirection;
      void main(){
        vec3 dir=normalize(vDirection);
        float h=max(0.,dir.y);
        float bearing=atan(dir.x,-dir.z)-atan(uSun.x,-uSun.z);
        vec2 uv=vec2(.594+bearing/TAU+.00009*uTime, .5005+asin(h)/PI);
        vec3 photo=texture2D(uSky,uv).rgb;
        float scatter=sat(dot(dir,normalize(uSun)));
        // The photographic low-cloud detail vanishes with the low layer.
        float cloudAmount=smoothstep(.0,.64,uLayers.x);
        float cumulus=smoothstep(-.19,.018,photo.r-photo.b)*smoothstep(.42,.89,photo.r);
        // Rayleigh angular response and a forward-scattering aerosol lobe.
        // The visibility forecast raises the diffuse horizon in humid air.
        float haze=smoothstep(.00009,.00065,uAir);
        float mu=dot(dir,normalize(uSun));
        float rayleigh=1.+mu*mu;
        float mie=.0625/max(.0625,1.5625-1.5*mu);
        float shaft=mie*sqrt(mie);
        float skyDepth=pow(h,.54)*(1.-.25*haze);
        vec3 clear=mix(vec3(.785,.90,.96),vec3(.039,.278,.572),skyDepth);
        clear+=vec3(.061,.067,.071)*skyDepth*(rayleigh-1.);
        clear+=vec3(.66,.568,.398)*(shaft+.23*mie)*uBeam*(.74+.48*haze);
        vec3 day=mix(clear,photo*vec3(.985,1.044,1.09),.34*cloudAmount*(1.-uRain*.77));
        day=mix(day,vec3(.955,.969,.968),cumulus*cloudAmount*.43);
        day+=cumulus*.11*cloudAmount;
        vec3 cloudy=mix(vec3(.28,.337,.377),vec3(.735,.779,.793),photo.g);
        day=mix(day,cloudy*(1.-.33*uRain),overcast()*.42);
        if(uDay>.001||uGold>.001)day=cloudRadiance(dir,day,scatter);
        float solarAltitude=uSun.y;
        vec3 twilight=sunset(dir);
        float clouds=sat(.56*cumulus*cloudAmount+.56*smoothstep(.61,.91,day.r)
          *max(uLayers.x,max(uLayers.y,uLayers.z*.57)));
        vec3 cloudLight=mix(vec3(.35,.29,.45),vec3(1.,.662,.383),sat(.29*photo.r+.56*scatter+.19*pow(scatter,14.)));
        twilight=mix(twilight,cloudLight,clouds*.82);
        // Fractured shafts in the vertical plane through the sun. Their
        // brightness tracks the cloud deck, altitude and forward scattering.
        float theta=atan(h-solarAltitude,sin(bearing));
        vec2 radial=vec2(cos(theta),sin(theta));
        float gaps=noise(radial*19.+uTime*.019)*.67+noise(radial*56.+uTime*.042)*.33;
        float apertures=smoothstep(.02,.24,uCloud)*(1.-smoothstep(.69,.98,max(uLayers.x,uLayers.y)));
        float rays=pow(max(0.,gaps-.22),2.)*apertures*(1.-uRain)*(.57+.43*uBeam);
        twilight+=vec3(.98,.58,.21)*rays*pow(scatter,3.)*.44;
        day=mix(day,twilight,uGold*(1.-.71*overcast()));
        float diskAngle=length(dir-normalize(uSun));
        float diskLight=(1.-smoothstep(.005,.0079,diskAngle))*1.85+1.03*exp(-diskAngle*69.)+.45*exp(-diskAngle*9.);
        float sunshine=smoothstep(-.016,.005,solarAltitude)*clearSun()*(1.-.63*clouds)
          *mix(.42,1.,smoothstep(.005,.36,uBeam)+uGold*(1.-smoothstep(.005,.36,uBeam)));
        day+=mix(vec3(1.,.963,.87),vec3(1.,.735,.325),uGold)*diskLight*sunshine;
        float moon=max(0.,dot(dir,uMoon));
        vec3 night=mix(vec3(.071,.145,.22),vec3(.007,.03,.075),pow(h,.55));
        vec3 m=normalize(uMoon);
        vec3 lateral=normalize(cross(m,vec3(.0,1.,.0)));
        vec2 disk=vec2(dot(lateral,dir),dot(cross(lateral,m),dir))*196.;
        vec3 moonNormal=normalize(lateral*disk.x+cross(lateral,m)*disk.y-m*sqrt(max(.0,1.-dot(disk,disk))));
        float lunarLight=smoothstep(-.10,.075,dot(moonNormal,uSun));
        float lunarMask=smoothstep(.999982,.99999,moon);
        float painted=smoothstep(.1,.79,uCloud);
        float nightCover=sat(max(uLayers.x,uLayers.y)+uLayers.z*.34);
        vec3 moonCloud=uDay<.999?cloudRadiance(dir,vec3(.0),moon):vec3(.0);
        night+=moonCloud*(.109+.088*uIllum)*nightCover+photo.b*.018*painted+vec3(.83,.89,1.)*(.14*uIllum*pow(moon,50.)+lunarLight*lunarMask)*(1.-uCloud*.68);
        vec2 star=vec2(atan(dir.x,dir.z),asin(dir.y))*460.;
        night+=step(.998,hash(floor(star)))*(1.-smoothstep(.08,.39,length(fract(star)-.5)))*.65*(1.-uCloud)*(1.-smoothstep(-.18,-.087,uSun.y));
        vec3 sky=mix(night,day,max(uDay,.81*uGold));
        sky=mix(skyColor(),sky,smoothstep(-.004,.024,dir.y)+.0);
        sky+=vec3(.81,.623,.279)*diskLight*sunshine*uGold*(1.-smoothstep(.0,.028,h));
        gl_FragColor=vec4(sky,1.);
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1,32,18),material);
  mesh.frustumCulled=false;
  mesh.renderOrder=60;
  return mesh;
}
