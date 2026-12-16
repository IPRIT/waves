import * as THREE from 'three';
import { canopy, closeCrowns } from './canopy';
import { landLight,terrainSunlight } from './atmosphere';
import { createRng, getLeaves } from '../proceduralTextures';
import type { LocalAtlas } from './textures';
import { type Coast } from './coast';
import { geometryAsset, Instances, join, radialBranch } from './instances';
import { type Uniforms, shared } from './sky';
import { TAU, smooth } from './waveTrain';

const woodVertex=/* glsl */ `${shared}
varying vec3 vWorld,vN,vTint;
varying vec2 vUV;
varying float vHeight;
void main(){
  vec3 world=(instanceMatrix*vec4(position,1.)).xyz;
  vHeight=position.y;
  vec3 base=instanceMatrix[3].xyz;
  float sway=sin(dot(base.xz,vec2(.165,.26))+uTime*(1.46+uWind*.35))+.45*sin(uTime*3.1+world.x);
  float flex=.0012*sq(max(0.,position.y));
  world.xz+=uWindDir.xz*flex*sway*(.24+uWind);
  #ifdef JUNGLE
    // Break the horizontal seam of equally high crowns on a distant slope.
    // Each plume bends differently, without adding extra card triangles.
    float asymmetry=dot(instanceMatrix[1].xyz,vec3(.0,.115,.0));
    world.y+=asymmetry*sin(base.x*.71+position.z*2.7+position.x*1.44);
  #endif
  #if defined(LEAF) || defined(BRANCH) || defined(PALM)
    float gust=sin(.91*world.x+1.16*world.z+uTime*2.7)+.42*cos(world.y*3.1-uTime*3.47);
    world+=vec3(.034,.063,.029)*gust*uv.y*(.18+min(1.7,uWind));
  #endif
  mat3 basis=mat3(instanceMatrix);
  vN=normalize(basis*(normal/vec3(dot(basis[0],basis[0]),dot(basis[1],basis[1]),dot(basis[2],basis[2]))));
  vTint=instanceColor;
  vUV=uv;
  vWorld=world;
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}
`;
const woodFragment=/* glsl */ `${shared}
${landLight}
varying vec3 vWorld,vN,vTint;
varying vec2 vUV;
varying float vHeight;
uniform float uCut;
uniform sampler2D uBranch,uBark,uPalm,uDry;
void main(){
  if(uCut>.5 && vWorld.x>0.)discard;
  vec3 L=normalize(mix(uMoon,uSun,max(.001,uDay)));
  vec3 N=normalize(vN);
  float sun=dot(N,L);
  float bd=length(vWorld-cameraPosition);
  vec3 col;
  float coverage=1.;
  #if defined(LEAF)
    vec3 vein=vec3(.136,.225,.083);
    float shine=pow(sat(dot(normalize(normalize(cameraPosition-vWorld)+L),N)),36.);
    float age=.5+.5*sin(vWorld.x*.86+vWorld.y*1.63+vWorld.z*.52);
    float ao=.53+.49*smoothstep(3.,11.,vHeight);
    float rib=1.-smoothstep(.007,.032,abs(vUV.x-.5));
    vec3 pigment=mix(vec3(.073,.181,.074),vec3(.288,.447,.113),age);
    col=(pigment*(.62+.53*max(.0,sun))+.21*vein*rib)*vTint*ao;
    col+=.131*shine*uBeam+.18*vec3(.55,.74,.18)*max(0.,-sun)*uBeam;
    col*=.83+.17*vUV.y;
    if(bd>31.)discard;
  #elif defined(BRANCH)
    vec4 leaf=texture2D(uBranch,vUV);
    float closeTo=1.-smoothstep(4.,21.,bd);
    coverage=smoothstep(.19,.62,leaf.a);
    // Retain a softly shadowed inner crown. Individual folded leaves carry
    // the silhouette and parallax at walking distance.
    float prune=smoothstep(.16,.88,noise(vWorld.xz*1.3+vWorld.y*1.17));
    coverage*=1.-closeTo*(.78+.22*prune);
    if(coverage<.10)discard;
    float ao=.41+.68*smoothstep(3.,11.,vHeight);
    float bright=.62+.37*max(0.,sun)+.12*max(0.,-sun);
    col=leaf.rgb*vTint*ao*bright*vec3(.743,.808,.929)+vec3(.021,.049,.043);
    col+=vec3(.112,.131,.035)*pow(sat(dot(normalize(cameraPosition-vWorld),-L)),3.)*uBeam*max(.0,-sun);
    col*=.91+.135*noise(vWorld.xz*.52);
  #elif defined(PALM)
    vec4 leaf=vHeight<7.75 ? texture2D(uDry,vUV) : texture2D(uPalm,vUV);
    coverage=smoothstep(.11,.40,leaf.a); if(coverage<.01)discard;
    col=leaf.rgb/max(.51,leaf.a)*vTint*(.64+.53*abs(sun))*(.62+.51*smoothstep(6.6,11.3,vHeight));
  #elif defined(BARK)
    vec3 fibre=texture2D(uBark,vUV*vec2(.68,1.9)).rgb;
    float knots=texture2D(uFoam,vec2(vUV.x*.79+vUV.y*.048,vUV.y*.46)).r;
    float split=.65+.23*knots+.16*sin(vUV.x*39.+knots);
    col=mix(vec3(.193,.16,.13),fibre*vec3(.748,.741,.674),.79);
    col*=split*(.44+.58*max(0.,sun))*(.62+.38*smoothstep(.0,4.7,vHeight));
  #else
    vec4 leaf=texture2D(uBranch,vUV);
    coverage=smoothstep(.26,.65,leaf.a); if(coverage<.01)discard;
    vec3 grain=texture2D(uFoam,vWorld.xz*.024+vWorld.y*.022).rgb;
    float occlusion=.42+.53*smoothstep(-.4,1.9,vHeight+.61*N.y+.18*grain.x);
    float lit=dot(N,L);
    float brightness=.63+.23*max(.0,lit)+.29*grain.r+.21*grain.b;
    vec3 foliage=leaf.rgb;
    col=foliage*occlusion*brightness*vTint*vec3(.765,.807,1.04)+vec3(.031,.057,.058);
    vec2 uv=atlasUV(vWorld.xz);
    vec3 photo=texture2D(uAtlas,uv).rgb;
    float mapped=smoothstep(.04,.112,photo.g-photo.r);
    col=mix(col,photo*vec3(.96,1.18,1.03),.36*mapped*atlasWeight(uv)*smoothstep(220.,800.,bd));
  #endif
  // These are opaque cutouts. A fractional framebuffer alpha shows the
  // page background through night foliage in a non-MSAA WebGL context.
  if(coverage<.36)discard;
  #if !defined(BARK)
    // Broad sky fill under the outer leaves, warm direct light above.
    // Preserve the dry lower palm fronds even under overcast skies.
    float green=smoothstep(.002,.086,col.g-col.r*.86);
    vec3 fill=vec3(.008,.047,.012)+col*vec3(.008,.14,.026);
    col+=fill*green*(.79+.27*overcast()+.18*max(.0,N.y));
  #endif
  vec4 field=localLight(vWorld);
  vec3 face=N;
  #if !defined(BARK)
    // At range the canopy acts like a continuous layer draped over the
    // mountain. Preserve the lobes of individual crowns in the foreground.
    vec2 g=field.ba*2.-1.;
    vec3 hill=vec3(g.x,sqrt(max(.0,1.-dot(g,g))),g.y);
    float farCrown=smoothstep(42.,415.,bd);
    face=normalize(N+hill*(.49+farCrown*1.03));
    field.g=mix(field.g,1.,.51+.27*max(.0,N.y));
    // Back-lit leaves transmit yellow-green light through thin edges.
    vec3 toEye=normalize(cameraPosition-vWorld);
    float through=pow(sat(dot(toEye,-uSun)),4.)*max(.0,-sun);
    col+=vec3(.149,.192,.041)*through*uBeam*field.r;
  #endif
  vec3 litColor=col*daylight(vWorld,face,field,1.);
  gl_FragColor=vec4(skyPass(atmosphere(litColor,bd),vWorld),1.);
}
`;

function plant(uniforms:Uniforms,part:'BARK'|'BRANCH'|'PALM'|'JUNGLE'|'LEAF'){
  return new THREE.ShaderMaterial({uniforms,defines:{[part]:1},side:THREE.DoubleSide,
    vertexShader:woodVertex,fragmentShader:woodFragment});
}

function coconutPalm(){
  const rand=createRng(577);
  const wood:THREE.BufferGeometry[]=[];
  const leaves:THREE.BufferGeometry[]=[];
  let base=new THREE.Vector3(0,-1,0);
  for(let i=1;i<=9;i++){
    const t=i/9;
    const next=new THREE.Vector3(1.47*Math.sin(t*1.78),-1+10.85*t,.57*t*t);
    wood.push(radialBranch(base,next,.195+.16*Math.pow(1-t,4),.181,8));
    base=next;
  }
  for(let i=0;i<6;i++) {
    wood.push(new THREE.SphereGeometry(.22,7,5).scale(1,1.28,1)
      .translate(base.x+.32*Math.cos(i),base.y-.19,base.z+.32*Math.sin(i)));
  }
  for(let i=0;i<25;i++){
    const a=i*2.39996;
    const age=i/24;
    const length=(2.84+rand()*1.37)*(1.-.24*age);
    const leaf=new THREE.PlaneGeometry(1,1,2,8);
    const positions=leaf.attributes.position;
    for(let j=0;j<positions.count;j++){
      const side=positions.getX(j);
      const t=positions.getY(j)+.5;
      const rise=(4.32-5.22*age)*t-(2.53+rand()*.27)*t*t;
      positions.setXYZ(j,t*length*(1.-Math.max(0,age-.69)*1.7),
        rise-Math.abs(side)*.53+t*.37*side,side*2.17);
    }
    leaf.rotateY(a);
    leaf.translate(base.x,base.y,base.z);
    leaf.computeVertexNormals();
    leaves.push(leaf);
  }
  return {wood:join(wood),leaves:join(leaves)};
}

function groveGeometry() {
  const tufts=[];
  const rng=createRng(253);
  for(let i=0;i<8;i++){
    const t=i/8, a=i*2.3999;
    const tuft=new THREE.PlaneGeometry(1.86+rng()*.45,2.1,1,1);
    tuft.rotateX(-t*1.72);
    tuft.translate(0,t*1.27+.38,.58-.5*t);
    tuft.rotateY(a);
    const p=tuft.attributes.position;
    for(let j=0;j<p.count;j++){
      const n=new THREE.Vector3().fromBufferAttribute(p,j);
      n.y-=.7;
      n.normalize();
      tuft.attributes.normal.setXYZ(j,n.x,n.y,n.z);
    }
    tufts.push(tuft);
  }
  return join(tufts);
}

export function forest(coast:Coast,u:Uniforms,clear:(x:number,z:number,radius?:number)=>boolean,mobile:boolean,habitat:LocalAtlas) {
  const group=new THREE.Group();
  const rand=createRng(coast.beach.id.split('').reduce((s,c)=>s*31+c.charCodeAt(0),151));
  const woods=new Instances(),palms=new Instances();
  const near=Array.from({length:3},()=>new Instances());
  const low=new Instances();
  const maps=getLeaves();
  for(const [k,v] of Object.entries(maps))u[k]={value:v};
  const shade=document.createElement('canvas');
  shade.width=shade.height=1024;
  const g=shade.getContext('2d',{alpha:false})!;
  g.translate(512,512);
  const tint=()=>{
    const light=.73+.38*rand();
    return new THREE.Color((.95+.19*rand())*light,light,(.91+.32*rand())*light);
  };
  const cos=Math.cos(u.uFacing.value),sin=Math.sin(u.uFacing.value);
  function plantAt(x:number,z:number,spacing:number) {
    const d=coast.sample(x,z);
    if(d>-5.8||coast.sample(x,z,3)>.02||coast.sample(x,z,2)>.39||!clear(x,z,Math.min(11,spacing*.81)))return;
    const y=coast.groundAt(x,z);
    const east=x*cos-z*sin, north=-x*sin-z*cos;
    const index=4*(Math.floor(420-north*840/habitat.span.y)*840+Math.floor(420+east*840/habitat.span.x));
    const rgb=habitat.pixels;
    const greenness=rgb[index+1]-Math.max(rgb[index],rgb[index+2]);
    const habitatScore=smooth(-7,24,greenness);
    if(rand()>habitatScore+.075+.12*smooth(9,34,y))return;
    const dist=Math.hypot(x,z);
    const isClose=dist<(mobile ? 185:277);
    const byBeach=d>-112 && y<19 && isClose;
    if(byBeach&&rand()<.11+coast.beach.coastalGeometry.palmDensity01*.13) {
      const sz=.68+rand()*.82;
      palms.add(x,y-.07,z,rand()*TAU,sz,sz,sz,tint());
    }else if(isClose&&dist<220&&y<28&&rand()>.06){
      const size=.74+rand()*.62;
      const species=rand()<.42?0:rand()<.48?1:2;
      near[species].add(x,y-.23,z,rand()*TAU,size,size*(.79+rand()*.54),size,tint());
      if(y<16){
        for(let i=0;i<3;i++){
          const ox=x+rand()*5-2.5,oz=z+rand()*4-2;
          if(!clear(ox,oz)||coast.sample(ox,oz,2)>.35||coast.sample(ox,oz,3)>.02)continue;
          const h=1.1+rand()*1.34;
          low.add(ox,coast.groundAt(ox,oz)-.21,oz,TAU*rand(),1.7,h,1.1+rand()*.94,tint());
        }
      }
    }else{
      const cover=clampSize(spacing*(.67+rand()*.7),d);
      const height=Math.min(12,cover*(.38+rand()*.47));
      const size=1-.56*smooth(1100,1500,dist);
      const col=tint();
      // Gradual changes in canopy hue between ridges and sheltered valleys
      // survive the mip levels of the individual leaves.
      const patch=.51*Math.sin(.047*x+.031*z)+.49*Math.sin(.013*x-.018*z+.068*y);
      col.r*=1+.31*patch;
      col.g*=1+.13*patch;
      col.b*=1-.15*patch;
      woods.add(x,y-.8,z,rand()*TAU,cover,height*size,cover*.92,col);
      if(dist<720&&clear(x+cover*.44,z-cover*.22,cover*.49))woods.add(x+cover*.44,y+height*.48,z-cover*.22,rand()*TAU,
        cover*.69,height*.83,cover*.65,col);
    }
    if(dist<520) {
      g.fillStyle='rgba(255,255,255,.55)';
      g.beginPath();
      g.ellipse(x,z,spacing*.89,spacing*.77,rand()*TAU,0,TAU);
      g.fill();
    }
  }
  function clampSize(spacing:number,d:number){return Math.min(spacing,1.1-d*.75);}
  // Three concentric density bands, in metres. Only the inner grove needs
  // individually curved leaf clusters. Distant crowns are rendered in one call.
  for(const [lo,hi,spacing] of [[0,250,mobile?7.3:6.1],[250,656,mobile?10:7.65],[656,1540,mobile?16:12.1]]){
    for(let x=-hi;x<hi;x+=spacing)for(let z=-hi;z<hi;z+=spacing){
      const dist=Math.hypot(x,z);
      if(dist>=hi||dist<lo)continue;
      plantAt(x+(rand()-.5)*spacing*.89,z+(rand()-.5)*spacing*.89,spacing);
    }
  }
  const shadeMap=new THREE.CanvasTexture(shade);
  shadeMap.flipY=false;
  u.uShade.value=shadeMap;
  const sunlight=terrainSunlight(u,mobile);
  const grove=geometryAsset('grove',groveGeometry);
  let plantParts:ReturnType<typeof coconutPalm>|undefined;
  const palm={
    wood:geometryAsset('palm-wood',()=> (plantParts??=coconutPalm()).wood),
    leaves:geometryAsset('palm-leaves',()=> (plantParts??=coconutPalm()).leaves),
  };
  const bark=plant(u,'BARK');
  const twig=plant(u,'BRANCH'),leaf=plant(u,'LEAF'),bush=plant(u,'JUNGLE');
  const update=near.map((batch,i)=>{
    let parts:ReturnType<typeof canopy>|undefined;
    const asset=(part:keyof ReturnType<typeof canopy>)=>geometryAsset('tree-'+i+'-'+part,()=>{
      parts??=canopy(6543+i*1127,i);
      return parts[part];
    });
    const t={wood:asset('wood'),sprigs:asset('sprigs'),leaves:asset('leaves'),twigs:asset('twigs')};
    group.add(batch.make(t.wood,bark,98),batch.make(t.sprigs,twig,98));
    return closeCrowns(group,batch,t,leaf,bark,mobile);
  });
  const palmLeaves=palms.make(palm.leaves,plant(u,'PALM'),100);
  const palmTrunks=palms.make(palm.wood,bark,100);
  group.add(woods.make(grove,bush,378),low.make(grove,bush,116),palmTrunks,palmLeaves);
  return {
    group,shadeMap,
    update(eye:THREE.Vector3,renderer:THREE.WebGLRenderer){
      sunlight.update(renderer);
      for(const fill of update)fill(eye);
    },
    dispose(){sunlight.dispose();},
  };
}
