import * as THREE from 'three';
import type {Coast} from './coast';
import type {Sites} from './textures';
import {shared,type Uniforms} from './sky';
import {roadPath} from './roadProfile';
import {landmarks} from './landmarks';
import {Instances,join} from './instances';
import {createRng} from '../proceduralTextures';

const lamp=()=>join([
  new THREE.CylinderGeometry(.036,.073,4.52,6).translate(0,2.24,0),
  new THREE.CylinderGeometry(.094,.106,.65,6).translate(0,.31,0),
  new THREE.BoxGeometry(.13,.14,1.08).translate(0,4.48,.41),
  new THREE.BoxGeometry(.27,.092,.424).translate(0,4.368,.79),
]);

/** Asphalt, parking surfaces and paths are projected by land.ts on the
 * precise terrain triangles. Here only the pieces above those surfaces are
 * modelled. Lamp positions and road paint are illustrative. */
export function streets(coast:Coast,sites:Sites,u:Uniforms){
  const scene=landmarks(coast,sites,u);
  const lights=new Instances(),posts=new Instances(),rails=new Instances();
  const pts:number[]=[],uv:number[]=[],widths:number[]=[],indices:number[]=[];
  const place=(x:number,y:number,z:number,across:number,along:number)=>{
    pts.push(x,y,z);uv.push(across,along);
  };
  const rng=createRng(65818);
  for(const line of sites[1]){
    const width=line[0];
    if(width<4)continue;
    const linePath=roadPath(line);
    let nextLamp=11+rng()*24,prev=-1,railEnd:THREE.Vector3|undefined,postAt=-1;
    let lastRailSide=0;
    for(const {x,z,ux,uz,station} of linePath){
      if(Math.max(Math.abs(x),Math.abs(z))>1008||coast.sample(x,z)>-.1){
        prev=-1;railEnd=undefined;continue;
      }
      const onBridge=coast.sample(x,z,3)>.02;
      const y=onBridge?2.43:coast.groundAt(x,z);
      const first=pts.length/3,half=width*.5;
      for(let j=-2;j<=2;j++){
        const dx=j*half*.5,a=x+ux*dx,b=z+uz*dx;
        const h=onBridge?y:coast.groundAt(a,b);
        widths.push(half);place(a,h+.065+.023*(1.-Math.abs(j)*.5),b,j*.5,station);
      }
      if(prev>=0)for(let k=0;k<4;k++){
        indices.push(prev+k,first+k,first+k+1,prev+k,first+k+1,prev+k+1);
      }
      prev=first;
      if(width<6)continue;
      const yaw=Math.atan2(ux,uz);
      if(station>nextLamp){
        nextLamp=station+33+7*rng();
        const a=x-(half+.7)*ux,b=z-(half+.7)*uz;
        if(!onBridge&&coast.sample(a,b)<-3&&coast.sample(a,b,3)<.03){
          lights.add(a,coast.groundAt(a,b)-.11,b,yaw,1,1,1);
        }
      }
      const drop=half+8.5;
      const l=coast.groundAt(x-drop*ux,z-drop*uz);
      const r=coast.groundAt(x+drop*ux,z+drop*uz);
      const side=l<r?-1:1;
      if(onBridge||Math.min(l,r)<y-1.6){
        const a=x+side*ux*(half+.18),b=z+side*uz*(half+.18);
        const pt=new THREE.Vector3(a,(onBridge?y:coast.groundAt(a,b))+.71,b);
        if(railEnd&&lastRailSide===side){
          const delta=pt.clone().sub(railEnd),length=delta.length();
          if(length>.025&&length<4.2){
            const m=new THREE.Matrix4().makeRotationFromQuaternion(
              new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,0,1),delta.divideScalar(length)));
            m.scale(new THREE.Vector3(.076,.19,length+.054));
            m.setPosition(pt.clone().lerp(railEnd,.5));
            rails.matrices.push(m);rails.colors.push(new THREE.Color(1,1,1));
          }
        }
        if(station>=postAt||!railEnd){
          posts.add(a,pt.y-.36,b,yaw,.105,.83,.116);
          postAt=station+2.9;
        }
        lastRailSide=side;railEnd=pt;
      }else railEnd=undefined;
    }
  }
  const surface=new THREE.BufferGeometry();
  surface.setAttribute('position',new THREE.Float32BufferAttribute(pts,3));
  surface.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  surface.setAttribute('aHalf',new THREE.Float32BufferAttribute(widths,1));
  surface.setIndex(indices);
  const road=new THREE.ShaderMaterial({uniforms:u,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,
    vertexShader:`attribute float aHalf; varying float vHalf;varying vec3 vWorld;varying vec2 vUV;
      void main(){
        vWorld=position;vUV=uv;vHalf=aHalf;
        gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`${shared}
      varying float vHalf;varying vec3 vWorld;varying vec2 vUV;
      uniform float uCut;
      void main(){
        if(uCut>.5 && vWorld.x>0.)discard;
        float dist=length(vWorld-cameraPosition);
        float x=vUV.x*vHalf;
        float px=clamp(fwidth(x),.008,.55);
        float centre=1.-smoothstep(.046,.068+px,abs(x));
        float dash=smoothstep(.15,.21,fract(vUV.y/7.6))*(1.-smoothstep(.74,.82,fract(vUV.y/7.6)));
        float shoulder=vHalf-abs(x);
        float edge=1.-smoothstep(.037,.058+px,abs(shoulder-.26));
        float grit=texture2D(uSurface,vWorld.xz*.52).r;
        float grain=texture2D(uFoam,vWorld.xz*.039).b;
        float worn=exp(-sq((abs(x)-vHalf*.51)/.53));
        vec3 col=vec3(.314,.329,.337)+.173*(grit-.51)+.097*(grain-.47)-.031*worn;
        col=mix(col,vec3(.527,.519,.481)*(.83+.46*grit),1.-smoothstep(.03,.16,shoulder));
        float mark=step(2.75,vHalf)*(.067/max(.067,px))*(.91+.14*grain);
        col=mix(col,vec3(.943,.823,.488),centre*dash*mark);
        col=mix(col,vec3(.911,.897,.849),edge*mark*.83);
        col*=lightColor()*cloudTransmission(vWorld);
        gl_FragColor=vec4(skyPass(atmosphere(col,dist),vWorld),1.);
      }`,
  });
  const fixtures=new THREE.ShaderMaterial({uniforms:u,
    vertexShader:`varying vec3 vWorld,vN;varying float vLamp;
      void main(){
        vWorld=(instanceMatrix*vec4(position,1.)).xyz;
        vN=normalize(mat3(instanceMatrix)*normal);
        vLamp=step(4.29,position.y)*step(position.y,4.418)*step(.49,position.z);
        gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.);
      }`,
    fragmentShader:`${shared}
      varying vec3 vWorld,vN;varying float vLamp;
      uniform float uCut;
      void main(){
        if(uCut>.5 && vWorld.x>0.)discard;
        vec3 col=vec3(.54,.56,.52)*(.61+.45*max(0.,dot(vN,uSun)))*lightColor();
        col+=vLamp*vec3(1.,.809,.55)*(1.-uDay);
        gl_FragColor=vec4(skyPass(atmosphere(col,length(vWorld-cameraPosition)),vWorld),1.);
      }`,
  });
  if(indices.length)scene.add(new THREE.Mesh(surface,road));
  scene.add(lights.make(lamp(),fixtures,360),rails.make(new THREE.BoxGeometry(1,1,1),fixtures,360),posts.make(new THREE.BoxGeometry(1,1,1),fixtures,360));
  return scene;
}
