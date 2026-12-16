import * as THREE from 'three';
import {shared,type Uniforms} from './sky';
import {coastUV} from './coast';
import {flow} from './shallows';

export const plumeCoordinates=/* glsl */ `
  const vec2 swept=vec2(944.,488.);
  vec2 plumeUV(vec2 p){return (p+vec2(472.,369.))/swept;}
  float inPlume(vec2 uv){
    return smoothstep(.005,.115,min(min(uv.x,uv.y),min(1.-uv.x,1.-uv.y)));
  }
`;

// Eulerian history of suspension in beach coordinates, separate from the
// moving displacement mesh. R = sand, G = entrained air, B = turbulent wake.
// All three are relative optical amounts, not a reported water quality index.
const fragment=/* glsl */ `${shared}
${coastUV}
${flow}
${plumeCoordinates}
uniform sampler2D uPlume,uPhase;
uniform float uElapsed,uErase;
varying vec2 vUV;
void main(){
  vec2 p=vUV*swept-vec2(472.,369.);
  vec4 ground=texture2D(uTerrain,coastUV(p));
  float d=ground.x;
  float depth=uTide-ground.y;
  if(uH<.065 || depth<-.38 || depth>max(2.2,uDb*2.3) || ground.w>.21){
    gl_FragColor=vec4(0.);return;
  }
  float storm=smoothstep(2.5,12.,uH);
  float path=d+clamp(-p.y-d,-90.,90.)*smoothstep(80.,415.,d);
  path=mix(path,-p.y+.00018*min(250000.,p.x*p.x),storm)-uLine;
  float tx=clamp(path*2.,0.,2046.);
  int ix=int(tx);
  vec4 wave=mix(texelFetch(uPhase,ivec2(ix,0),0),texelFetch(uPhase,ivec2(ix+1,0),0),fract(tx));
  float phase=wave.x+uKx*p.x+frontOffset(p.x)*(1.-storm)+arrivalOffset(p.y,d)+uClock;
  float relative=atan(sin(phase),cos(phase));
  float waveTime=uTime+wave.x/uOmega*mix(1.08,1.9,smoothstep(1.,23.,depth));
  float group=waveSet(waveTime,p.x)*mix(crestGain(p.x),1.,storm);
  float age=breakingAge(p.x,wave.x,relative,group,depth);
  float height=uH*group;
  float behind=relative/max(.004,wave.y);
  float roller=smoothstep(.35,.91,age)*(1.-smoothstep(1.1,2.1,depth/max(.21,uDb*group)));
  float impact=roller*exp(-sq((behind-.54)/max(1.34,.83*height)));
  float coupling=flowAmount(p,max(.0,depth));
  vec4 flowData=texture2D(uFlow,flowUV(p));
  vec2 v=clamp(flowData.yz/max(.06,flowData.x),vec2(-3.9),vec2(3.9))*coupling;
  float collision=flowData.a*coupling*smoothstep(.14,1.33,length(v));
  float source=max(impact,collision);
  float lift=smoothstep(.35,1.36,height)*source;
  float air=smoothstep(.12,.79,height)*source;
  // Dispersed material is swept by the return current with the bore,
  // then carried across the face by weaker, counter-rotating eddies.
  vec2 rot=texture2D(uFoam,p*.013+vec2(.002,-.004)*uTime).rg-.5;
  float retreat=.19+.42*smoothstep(.02,.74,depth);
  vec2 transport=v*.74+rot*.83+vec2(-uKx*6.,-.32*retreat+.25*cos(phase))*roller;
  vec2 back=vUV-uElapsed*transport/swept;
  vec3 past=texture2D(uPlume,back).rgb;
  vec2 dUV=1./vec2(textureSize(uPlume,0));
  vec3 neighbours=.25*(texture2D(uPlume,back+vec2(dUV.x,0.)).rgb+texture2D(uPlume,back-vec2(dUV.x,0.)).rgb
    +texture2D(uPlume,back+vec2(0.,dUV.y)).rgb+texture2D(uPlume,back-vec2(0.,dUV.y)).rgb);
  vec3 field=mix(past,neighbours,min(.27,uElapsed*(.39+1.51*past.b)))*(1.-uErase);
  float patchiness=smoothstep(.08,.75,.41*noise(p*.072)+.59*noise(p*.27+rot));
  vec3 entrain=vec3(lift*(1.9+3.26*patchiness),air*4.3,source*4.6);
  vec3 decay=vec3(.113+.074*patchiness,.51,.29);
  field=field*exp(-uElapsed*decay);
  field+=(1.-field)*(1.-exp(-uElapsed*entrain));
  // Stochastic rounding prevents a residual flat tint in the RGBA8 fallback.
  field+=vec3((hash(gl_FragCoord.xy+fract(uTime)*913.)-.5)/255.);
  gl_FragColor=vec4(clamp(field,0.,1.),1.);
}
`;

export class Suspension {
  private scene=new THREE.Scene();
  private camera=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  private a:THREE.WebGLRenderTarget;
  private b:THREE.WebGLRenderTarget;
  private mesh:THREE.Mesh<THREE.PlaneGeometry,THREE.ShaderMaterial>;
  private elapsed=0;
  private erase=true;
  constructor(private u:Uniforms,mobile:boolean){
    const w=mobile?448:832;
    this.a=new THREE.WebGLRenderTarget(w,Math.round(w*488/944),{depthBuffer:false});
    this.b=this.a.clone();
    u.uPlume={value:this.a.texture};
    this.mesh=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
      uniforms:{...u,uElapsed:{value:0},uErase:{value:1}},depthWrite:false,depthTest:false,
      vertexShader:`varying vec2 vUV;void main(){vUV=uv;gl_Position=vec4(position.xy,.0,1.);}`,
      fragmentShader:fragment,
    }));
    this.scene.add(this.mesh);
  }
  reset(){this.erase=true;}
  step(renderer:THREE.WebGLRenderer,dt:number){
    this.elapsed+=dt;
    if(!this.erase&&(this.elapsed<1/24||this.u.uH.value<.065))return;
    const uniforms=this.mesh.material.uniforms;
    uniforms.uErase.value=this.erase?1:0;
    uniforms.uElapsed.value=Math.min(.135,this.elapsed);
    this.elapsed=0;this.erase=false;
    renderer.setRenderTarget(this.b);
    renderer.render(this.scene,this.camera);
    renderer.setRenderTarget(null);
    const prev=this.a;this.a=this.b;this.b=prev;
    this.u.uPlume.value=this.a.texture;
  }
  dispose(){
    this.mesh.material.dispose();this.mesh.geometry.dispose();
    this.a.dispose();this.b.dispose();
  }
}
