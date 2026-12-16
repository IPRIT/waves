import * as THREE from 'three';
import { type Uniforms, shared } from './sky';
import { coastUV } from './coast';

// 320 m of shore, 76 m into the water and 24 m of exposed sand. The numerical
// domain is independent of the camera so the backwash survives a pan or zoom.
export const flow = /* glsl */ `
uniform sampler2D uFlow;
uniform float uFlowGain;
const vec2 fieldSpan=vec2(320.,100.);
vec2 flowUV(vec2 p){return (p+vec2(160.,76.))/fieldSpan;}
float flowAmount(vec2 p,float d){
  vec2 uv=flowUV(p);
  float mask=smoothstep(.0,.11,min(min(uv.x,uv.y),min(1.-uv.x,1.-uv.y)));
  return uFlowGain*mask*(1.-smoothstep(.88,1.42,d/max(.58,uDb)));
}
`;

const solver = /* glsl */ `${shared}
${coastUV}
${flow}
uniform sampler2D uPhase;
uniform vec2 uCell;
uniform float uStep,uReset,uShortPhase,uSecondary,uSecAngle;
varying vec2 vUV;
const float gravity=9.80665;
const float dry=.004;
// A cell stores h, hu, hv and a floating foam tracer. Velocities are
// reconstructed only on wet cells. Limit kinetic energy as cells run dry.
vec2 velocity(vec3 q){
  return q.yz/max(.027,q.x);
}
vec3 flux(vec3 q,vec2 vel,vec2 n){
  return dot(vel,n)*q+vec3(0.,(.5*gravity*q.x*q.x)*n);
}
// Local Lax-Friedrichs flux with Audusse hydrostatic reconstruction.
// The pressure correction is essential: a sloping wet bed at rest cannot
// generate waves merely because adjacent cells have different water depths.
vec3 face(vec3 a,vec3 b,float baseA,float baseB,vec2 n){
  float lip=max(baseA,baseB);
  vec2 va=velocity(a),vb=velocity(b);
  float ha=max(0.,a.x+baseA-lip),hb=max(0.,b.x+baseB-lip);
  vec3 left=vec3(ha,ha*va), right=vec3(hb,hb*vb);
  float signal=max(abs(dot(va,n))+sqrt(gravity*ha),abs(dot(vb,n))+sqrt(gravity*hb));
  vec3 f=.5*(flux(left,va,n)+flux(right,vb,n)-signal*(right-left));
  return f+vec3(0.,.5*gravity*(sq(a.x)-sq(ha))*n);
}
float bedAt(vec2 uv){return texture2D(uTerrain,coastUV(uv*fieldSpan-vec2(160.,76.))).y;}
vec4 incoming(vec2 p,float d,float depth){
  float s=clamp(d-uLine,.0,1023.);
  float tx=s*2.;
  int i=int(tx);
  vec4 a=mix(texelFetch(uPhase,ivec2(i,0),0),texelFetch(uPhase,ivec2(i+1,0),0),fract(tx));
  float ph=a.x+uKx*p.x+frontOffset(p.x)+arrivalOffset(p.y,d)+uClock;
  float group=waveSet(uTime+a.x/uOmega*mix(1.08,1.9,smoothstep(1.,23.,depth)),p.x);
  float amp=min(a.b*group*crestGain(p.x),.337/max(.0001,a.y));
  float secondaryAmp=min(uH*.137,uSecondary*.36+.014*uH)*smoothstep(.0,.72,depth);
  float crossSea=secondaryAmp*cos(a.x*1.36+p.x*uSecAngle+uShortPhase);
  float wind=min(.06,uWind*.044)*min(1.,uH*3.);
  float chop=wind*(.77*sin(.81*dot(p,uWindDir.xz)-2.81*uTime)+.48*cos(p.x*.62-p.y*.83-uTime*3.18));
  float eta=amp*(.95*cos(ph)+.144*cos(2.*ph-.22))+crossSea+chop;
  float h=max(.0,depth+eta);
  float speed=sqrt(gravity/max(.22,depth));
  vec2 va=normalize(vec2(-uKx,max(.001,a.y)))*eta*speed;
  va.x+=crossSea*sign(-uSecAngle)*speed*.54+chop*speed*.42;
  return vec4(h,h*va,.0);
}
void main(){
  vec2 p=vUV*fieldSpan-vec2(160.,76.);
  vec4 terrain=texture2D(uTerrain,coastUV(p));
  float z=terrain.y,depth=uTide-z;
  if(depth< -2.7 || terrain.a>.03){gl_FragColor=vec4(0.);return;}
  vec4 target=incoming(p,terrain.x,depth);
  float relaxation=1.-flowAmount(p,depth);
  if(uReset>.5 || relaxation>.999 || depth>4.5){
    gl_FragColor=target;return;
  }
  vec2 x=vec2(uCell.x,0.),y=vec2(0.,uCell.y);
  vec4 state=texture2D(uFlow,vUV);
  vec3 a=state.xyz;
  vec3 l=texture2D(uFlow,vUV-x).xyz,r=texture2D(uFlow,vUV+x).xyz;
  vec3 d=texture2D(uFlow,vUV-y).xyz,b=texture2D(uFlow,vUV+y).xyz;
  vec3 fluxX=face(a,r,z,bedAt(vUV+x),vec2(1.,0.))+face(a,l,z,bedAt(vUV-x),vec2(-1.,0.));
  vec3 fluxY=face(a,b,z,bedAt(vUV+y),vec2(0.,1.))+face(a,d,z,bedAt(vUV-y),vec2(0.,-1.));
  vec2 cell=uCell*fieldSpan;
  vec3 q=a-uStep*(fluxX/cell.x+fluxY/cell.y);
  q=mix(q,target.xyz,min(1.,relaxation*uStep*15.));
  if(q.x<dry){gl_FragColor=vec4(0.);return;}
  q.x=min(q.x,max(.44,depth+uH*1.56));
  vec2 v=velocity(q);
  float speed=length(v);
  // Shallow friction and a bounded Froude number regularise the wet/dry front.
  float limit=min(5.25,sqrt(gravity*max(.034,q.x))*2.4);
  v*=min(1.,limit/max(.0001,speed))/(1.+uStep*(.011+.027*speed/max(.023,q.x)));
  q.yz=v*q.x;
  vec2 dvx=(velocity(r)-velocity(l))/(2.*cell.x);
  vec2 dvy=(velocity(b)-velocity(d))/(2.*cell.y);
  float compression=max(.0,-dvx.x-dvy.y);
  float overturn=abs(dvx.y-dvy.x);
  float frontrunner=smoothstep(.25,1.75,compression+.23*overturn);
  float froude=speed/sqrt(gravity*max(.04,q.x));
  float aeration=max(frontrunner,.51*smoothstep(.41,1.02,froude));
  float age=texture2D(uFlow,vUV-uStep*v/fieldSpan).w;
  float foam=age*exp(-uStep*(.35+.095*speed));
  foam+=(1.-foam)*min(1.,uStep*8.6*aeration)*smoothstep(.08,.38,uH);
  gl_FragColor=vec4(q,foam);
}
`;

/** Limited to the surf band: dispersive wave fronts offshore, conservative
 * depth-averaged transport for the final run-up and reflected bores. */
export class Shallows {
  private scene=new THREE.Scene();
  private camera=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  private a:THREE.WebGLRenderTarget;
  private b:THREE.WebGLRenderTarget;
  private mesh:THREE.Mesh<THREE.PlaneGeometry,THREE.ShaderMaterial>;
  private elapsed=0;
  private step:number;
  private reset=true;
  private level=0;
  private amp=0;
  private strength=0;
  constructor(private u:Uniforms,mobile:boolean){
    const w=mobile?448:768;
    const h=Math.round(w*100/320);
    this.step=mobile?1/60:1/90;
    this.a=new THREE.WebGLRenderTarget(w,h,{depthBuffer:false,type:THREE.HalfFloatType,
      format:THREE.RGBAFormat,magFilter:THREE.LinearFilter,minFilter:THREE.LinearFilter});
    this.b=this.a.clone();
    this.mesh=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
      uniforms:{...u,uCell:{value:new THREE.Vector2(1/w,1/h)},uStep:{value:this.step},uReset:{value:1}},
      depthWrite:false,depthTest:false,
      vertexShader:`varying vec2 vUV;void main(){vUV=uv;gl_Position=vec4(position.xy,.0,1.);}`,
      fragmentShader:solver,
    }));
    this.scene.add(this.mesh);
    u.uFlow.value=this.a.texture;
  }
  update(renderer:THREE.WebGLRenderer,dt:number,active:boolean){
    const u=this.u;
    if(!active||u.uH.value>3.1||u.uH.value<.08){
      u.uFlowGain.value=this.strength=0;
      this.reset=true;
      return;
    }
    const jump=Math.abs(u.uTide.value-this.level)>.095||Math.abs(this.amp-u.uH.value)>.15;
    this.level=u.uTide.value;this.amp=u.uH.value;
    if(jump){this.reset=true;this.strength=0;}
    this.elapsed+=dt;
    const iterations=this.reset ? 1:Math.min(4,Math.floor(this.elapsed/this.step));
    if(!iterations)return;
    const s=this.mesh.material.uniforms;
    u.uFlowGain.value=1;
    for(let i=0;i<iterations;i++){
      s.uReset.value=this.reset?1:0;
      renderer.setRenderTarget(this.b);
      renderer.render(this.scene,this.camera);
      const tmp=this.a;this.a=this.b;this.b=tmp;
      u.uFlow.value=this.a.texture;
      this.reset=false;
    }
    this.strength=Math.min(1,this.strength+iterations*this.step*.79);
    u.uFlowGain.value=this.strength;
    this.elapsed%=this.step;
    renderer.setRenderTarget(null);
  }
  dispose(){
    this.mesh.material.dispose();
    this.mesh.geometry.dispose();
    this.a.dispose();
    this.b.dispose();
  }
}
