import * as THREE from 'three';
import { createRng } from '../proceduralTextures';
import { shared, type Uniforms } from './sky';

export function rain(u:Uniforms,mobile:boolean) {
  const capacity=mobile?1800:5300;
  const seed=createRng(92035);
  const a=new Float32Array(6*capacity);
  const h=new Float32Array(2*capacity);
  for(let i=0;i<capacity;i++){
    for(let j=0;j<3;j++)a[6*i+j]=a[6*i+j+3]=seed();
    h[i*2+1]=1;
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.BufferAttribute(a,3));
  geo.setAttribute('aEnd',new THREE.BufferAttribute(h,1));
  const mat=new THREE.ShaderMaterial({
    uniforms:u,transparent:true,depthWrite:false,
    vertexShader:`${shared}
      attribute float aEnd;
      varying float vAlpha;
      void main(){
        vec3 velocity=vec3(.0,-5.7-position.y*3.2,.0)+uWindDir*uWind*5.2;
        vec3 point=mod(position*37.+uTime*velocity-cameraPosition+18.5,37.)-18.5;
        float falloff=1.-smoothstep(8.,18.,length(point));
        point+=velocity*aEnd*.018;
        gl_Position=projectionMatrix*viewMatrix*vec4(point+cameraPosition,1.);
        vAlpha=falloff*(.09+.19*position.x)*smoothstep(.0,.4,uRain)*(.47+.53*uDay);
      }`,
    fragmentShader:`varying float vAlpha;
      void main(){gl_FragColor=vec4(.79,.88,.92,vAlpha);}`,
  });
  const drops=new THREE.LineSegments(geo,mat);
  drops.frustumCulled=false;
  drops.layers.set(2);
  drops.renderOrder=90;
  drops.onBeforeRender=()=>{
    geo.setDrawRange(0,2*Math.round(capacity*u.uRain.value));
  };
  return drops;
}
