import * as THREE from 'three';
import type { Uniforms } from './sky';

export const shadows = /* glsl */ `
uniform mat4 uLightVP;
uniform sampler2D uShadow;
uniform float uShadowStep;
float visibility(vec3 p){
  if(uShadowStep<.00001)return 1.;
  vec3 uvw=(uLightVP*vec4(p,1.)).xyz*.5+.5;
  // A tap on an inclined beach has a different receiver depth. Predict
  // that depth at the centre of each texel, including sub-texel motion.
  vec3 dx=dFdx(uvw),dy=dFdy(uvw);
  float det=dx.x*dy.y-dx.y*dy.x;
  vec2 slope=vec2(dx.z*dy.y-dy.z*dx.y,dy.z*dx.x-dx.z*dy.x)
    *sign(det)/max(abs(det),1.e-14);
  float edge=smoothstep(.40,.5,max(abs(uvw.x-.5),abs(uvw.y-.5)));
  if(edge>=1.||uvw.z>=1.||uvw.z<=0.)return 1.;
  float occ=0.;
  float depth=uvw.z-.000029-.000067*(1.-smoothstep(.16,.68,uSun.y));
  vec2 base=floor(uvw.xy/uShadowStep)+.5;
  vec2 sub=uvw.xy/uShadowStep-base;
  for(int j=-1;j<=1;j++){
    for(int i=-1;i<=1;i++){
      vec2 off=vec2(float(i),float(j));
      vec2 tap=(base+off)*uShadowStep;
      vec2 weights=1.-abs(off-sub)*.6666667;
      float z=depth+clamp(dot(slope,tap-uvw.xy),-.0025,.0025);
      occ+=weights.x*weights.y*step(texture2D(uShadow,tap).r,z);
    }
  }
  vec2 norm=vec2(1.6666667)-abs(sub)*.6666667;
  return 1.-(1.-edge)*occ/(norm.x*norm.y)*smoothstep(.0,.18,uSun.y);
}
`;

/** Re-render a local sun depth map only after a move or a change of sun angle. */
export class SunShadows {
  private target:THREE.WebGLRenderTarget;
  private camera=new THREE.OrthographicCamera(-145,145,145,-145,.1,970);
  private direction=new THREE.Vector3();
  private centre=new THREE.Vector3(9000,0,9000);
  private last=-2000;
  private blank:THREE.Texture;
  constructor(private u:Uniforms, mobile:boolean){
    const res=mobile?1024:2048;
    const depthTexture=new THREE.DepthTexture(res,res,THREE.UnsignedIntType);
    depthTexture.minFilter=depthTexture.magFilter=THREE.NearestFilter;
    this.blank=u.uShade.value;
    this.target=new THREE.WebGLRenderTarget(res,res,{
      depthTexture,
    });
    u.uShadow={value:this.blank};
    u.uLightVP={value:new THREE.Matrix4()};
    u.uShadowStep={value:0};
  }
  update(r:THREE.WebGLRenderer,scene:THREE.Scene,camera:THREE.PerspectiveCamera,ms:number) {
    const u=this.u;
    if(camera.position.y>460||u.uDay.value<.08||u.uCut.value>.5){
      u.uShadowStep.value=0;
      this.last=-2000;
      return;
    }
    const l=u.uSun.value as THREE.Vector3;
    const pos=camera.position;
    if(ms-this.last<700 ||
      (this.last>0&&this.direction.distanceToSquared(l)<.0008&&Math.abs(pos.x-this.centre.x)<62&&Math.abs(pos.z-this.centre.z)<62))return;
    this.direction.copy(l);
    this.centre.set(pos.x,3,pos.z);
    const c=this.camera;
    c.position.copy(l);
    c.position.y=Math.max(.24,l.y);
    c.position.normalize().multiplyScalar(488).add(this.centre);
    c.lookAt(this.centre);
    c.updateMatrixWorld();
    u.uLightVP.value.multiplyMatrices(c.projectionMatrix,c.matrixWorldInverse);
    u.uShadow.value=this.blank;
    u.uShadowStep.value=0;
    r.setRenderTarget(this.target);
    r.render(scene,c);
    r.setRenderTarget(null);
    u.uShadowStep.value=1/this.target.width;
    u.uShadow.value=this.target.depthTexture;
    this.last=ms;
  }
  invalidate() {this.last=-2000;}
  dispose(){this.target.dispose();}
}
