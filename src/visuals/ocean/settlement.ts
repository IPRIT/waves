import * as THREE from 'three';
import type { Coast } from './coast';
import type { Sites } from './textures';
import { type Uniforms, shared } from './sky';
import { shadows } from './shadow';
import { landLight } from './atmosphere';
import { TAU } from './waveTrain';
import { join } from './instances';

/** Step the wings across a slope, following the fall line of the sampled
 * terrain. A single roof at the highest corner of a long hotel can otherwise
 * leave a sea-facing masonry wall tens of metres high. */
export function hillsideWings(coast:Coast,outline:THREE.Vector2[],hotel:boolean,level=0):THREE.Vector2[][]{
  const area=Math.abs(THREE.ShapeUtils.area(outline));
  if(area<14)return [];
  if(level>=5||area<60)return [outline];
  const sample=(p:THREE.Vector2)=>coast.sample(p.x,p.y,1);
  const levels=outline.map(sample);
  const rise=Math.max(...levels)-Math.min(...levels);
  if(rise<=(hotel?4.6:5.2))return [outline];
  // Choose the edge direction that best tracks elevation. Snapping to
  // a local building axis keeps the wings rectangular on diagonal slopes.
  const centre=new THREE.Vector2();
  for(const p of outline)centre.add(p);
  centre.multiplyScalar(1/outline.length);
  const axis=new THREE.Vector2();
  let longest=0;
  for(let i=0;i<outline.length;i++){
    const edge=outline[(i+1)%outline.length].clone().sub(outline[i]);
    if(edge.lengthSq()>longest){axis.copy(edge);longest=edge.lengthSq();}
  }
  axis.normalize();
  const perpendicular=new THREE.Vector2(-axis.y,axis.x);
  const score=(n:THREE.Vector2)=>{
    const coords=outline.map(p=>p.dot(n));
    const half=(Math.max(...coords)-Math.min(...coords))*.44;
    return half<4.2?0:Math.abs(sample(centre.clone().addScaledVector(n,half))-sample(centre.clone().addScaledVector(n,-half)));
  };
  if(score(perpendicular)>score(axis))axis.copy(perpendicular);
  const coords=outline.map(p=>p.dot(axis));
  const mid=(Math.max(...coords)+Math.min(...coords))*.5;
  const split=(sign:number)=>{
    const points:THREE.Vector2[]=[];
    for(let i=0;i<outline.length;i++){
      const j=(i+1)%outline.length;
      const a=sign*(coords[i]-mid),b=sign*(coords[j]-mid);
      if(a>=0)points.push(outline[i]);
      if(a*b<0)points.push(outline[i].clone().lerp(outline[j],a/(a-b)));
    }
    return points.length>2?hillsideWings(coast,points,hotel,level+1):[];
  };
  return [...split(1),...split(-1)];
}

/** Keep the surveyed footprint. Separate the sloping stone plinth from
 * occupied floors, and build the eaves and terraces in metres. */
export function buildings(coast:Coast,sites:Sites,u:Uniforms){
  const vertices:number[]=[],triangles:number[]=[],attributes:number[]=[];
  const point=(p:THREE.Vector2,h:number,along:number,above:number,part:number,seed:number)=>{
    vertices.push(p.x,h,p.y);
    attributes.push(along,above,part,seed);
  };
  const slab=(a:THREE.Vector2,b:THREE.Vector2,c:THREE.Vector2,d:THREE.Vector2,low:number,high:number,
    part:number,seed:number,columns=1,floors=1)=>{
    const start=vertices.length/3;
    point(a,low,0,0,part,seed);
    point(b,low,columns,0,part,seed);
    point(c,high,0,floors,part,seed);
    point(d,high,columns,floors,part,seed);
    triangles.push(start,start+2,start+1,start+2,start+3,start+1);
  };
  const bali=coast.beach.lat<0;
  for(const entry of sites[0]){
    if(entry[1]>=3)continue;
    const polygon:THREE.Vector2[]=[];
    for(let i=2;i<entry.length;i+=2) {
      const p=new THREE.Vector2(entry[i]/10,entry[i+1]/10);
      if(!polygon.length||polygon[polygon.length-1].distanceToSquared(p)>.03)polygon.push(p);
    }
    if(polygon.length<3)continue;
    const wings=hillsideWings(coast,polygon,entry[1]===1);
    for(const outline of wings){
    const count=outline.length;
    if(count<3)continue;
    const heights=outline.map(p=>coast.sample(p.x,p.y,1));
    const centre=new THREE.Vector2();
    for(let j=0;j<count;j++){
      const a=outline[j],b=outline[(j+1)%count];
      centre.add(a);
      const n=Math.ceil(a.distanceTo(b)/5);
      for(let k=1;k<n;k++)heights.push(coast.sample(a.x+(b.x-a.x)*k/n,a.y+(b.y-a.y)*k/n,1));
    }
    centre.multiplyScalar(1/count);
    heights.push(coast.sample(centre.x,centre.y,1));
    const base=Math.min(...heights),top=Math.max(...heights);
    const hotel=entry[1]===1,temple=entry[1]===2;
    if(base<-.1||top-base>9)continue;
    const seed=(Math.abs(entry[2]*37+entry[3]*13)%421)/421;
    const area=Math.abs(THREE.ShapeUtils.area(outline));
    const near=centre.lengthSq()<470**2||hotel;
    const floors=hotel?(wings.length>1?2:4):Math.max(1,Math.round(entry[0]/33));
    const height=hotel?3.4*floors:Math.max(entry[0]/10,3.35);
    const deck=top+.23;
    const roof=deck+height;
    const tile=temple||(wings.length===1&&!hotel&&count<=5&&area<490&&floors<4&&seed<(bali?.94:.77));
    const suites=hotel||(!temple&&floors>=2&&area>160);
    const overhang=tile?.78:hotel?1.56:near?.44:.21;
    const centreTop=centre.clone();
    const ring=(width:number)=>outline.map((p,j)=>{
      const v1=p.clone().sub(outline[(j+count-1)%count]).normalize();
      const v2=outline[(j+1)%count].clone().sub(p).normalize();
      const n=v1.clone().add(v2).normalize();
      const orient=THREE.ShapeUtils.isClockWise(outline)?-1:1;
      const scale=orient*width/Math.max(.61,v1.dot(n));
      return new THREE.Vector2(p.x+n.y*scale,p.y-n.x*scale);
    });
    const rim=ring(overhang);
    const terrace=ring(hotel?2.45:1.04);
    const rail=ring(hotel?2.25:.91);
    const flat=(corners:THREE.Vector2[],h:number,part:number)=>{
      const face=THREE.ShapeUtils.triangulateShape(corners,[]);
      const start=vertices.length/3;
      for(const p of corners)point(p,h,p.x,p.y,part,seed);
      for(const [a,b,c] of face)triangles.push(start+a,start+b,start+c);
    };
    if(tile){
      // A hip with a short ridge parallel to the long axis. The wide,
      // shaded soffit and the ridge change the actual projected silhouette.
      let length=0;
      const axis=new THREE.Vector2();
      for(let j=0;j<count;j++){
        const side=outline[(j+1)%count].clone().sub(outline[j]);
        if(side.length()>length){length=side.length();axis.copy(side).normalize();}
      }
      const width=area/Math.max(2,length);
      const peak=roof+Math.max(1.05,Math.min(temple?6.2:3.85,width*(temple?.49:.27)));
      const half=Math.max(0,(length-width)*.45);
      const hip=rim.map(p=>centreTop.clone().addScaledVector(axis,Math.sign(p.clone().sub(centre).dot(axis))*half));
      for(let j=0;j<count;j++){
        const k=(j+1)%count;
        slab(rim[j],rim[k],hip[j],hip[k],roof,peak,temple?4:2,seed,rim[j].distanceTo(rim[k]),width*.5);
      }
    }else flat(rim,roof,hotel?5:1);
    for(let j=0;j<count;j++){
      const k=(j+1)%count,a=outline[j],b=outline[k];
      const length=a.distanceTo(b);
      const edgeSeed=seed+.017*(j%5);
      const modules=Math.max(1,Math.round(length/(hotel?5.7:3.95)));
      slab(a,b,a,b,base-1.6,deck,0,seed,length,deck-base+1.6);
      slab(a,b,a,b,deck,roof,suites?-2:-1,edgeSeed,modules,floors);
      slab(rim[j],rim[k],rim[j],rim[k],roof-.21,roof+.04,3,seed);
      if(!near)continue;
      slab(a,b,rim[j],rim[k],roof-.21,roof-.21,7,seed);
      if(!tile)slab(rim[j],rim[k],rim[j],rim[k],roof+.04,roof+.42,3,seed);
      if(!suites||length<3.6)continue;
      // Recessed windows, slabs with real thickness and perforated rails.
      for(let n=0;n<Math.min(12,floors);n++){
        const h=deck+height*n/floors;
        const c=terrace[j],d=terrace[k];
        slab(a,b,c,d,h,h,5,seed);
        slab(c,d,c,d,h-.21,h,3,seed);
        slab(a,b,c,d,h-.21,h-.21,7,seed);
        const left=rail[j],right=rail[k];
        slab(left,right,left,right,h,h+1.02,6,seed,modules);
        if(hotel)for(let k=0;k<modules;k++){
          const t=k/modules;
          const p=a.clone().lerp(b,t),q=c.clone().lerp(d,t);
          slab(p,q,p,q,h,h+2.42,3,seed);
          const fa=c.clone().lerp(d,t+.06/modules),fb=c.clone().lerp(d,t+.32/modules);
          slab(fa,fb,fa,fb,h,h+.65,8,seed);
        }
      }
    }
    }
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  geo.setAttribute('aSite',new THREE.Float32BufferAttribute(attributes,4));
  geo.setIndex(triangles);
  const mat=new THREE.ShaderMaterial({
    uniforms:u,side:THREE.DoubleSide,
    vertexShader:`
    attribute vec4 aSite;
    varying vec4 vSite;
    varying vec3 vWorld;
    void main(){
      vSite=aSite;vWorld=position;
      gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
    }`,
    fragmentShader:`${shared}
    ${shadows}
    ${landLight}
    varying vec3 vWorld;
    varying vec4 vSite;
    uniform sampler2D uRock;
    uniform float uCut;
    void main(){
      if(uCut>.5 && vWorld.x>0.)discard;
      vec3 n=normalize(cross(dFdx(vWorld),dFdy(vWorld)));
      vec3 view=cameraPosition-vWorld;
      float dist=length(view),seed=vSite.w;
      float detail=1.-smoothstep(185.,750.,dist);
      float part=vSite.z;
      float night=1.-smoothstep(.012,.14,uSun.y);
      vec3 plaster=mix(vec3(.702,.626,.538),vec3(.968,.945,.88),.22+.78*seed);
      vec3 color=plaster;
      vec3 emitted=vec3(0.);
      if(part<-.5){
        float resort=step(1.5,-part);
        vec2 st=fract(vSite.xy);
        float room=hash(floor(vSite.xy)+vec2(seed*219.,seed*41.));
        float halfWidth=mix(.239,.401,resort)+.037*room;
        float halfHeight=mix(.241,.345,resort);
        vec2 toEdge=vec2(halfWidth,halfHeight)-abs(st-vec2(.5,.478));
        float aa=min(.077,.58*fwidth(vSite.x)+.004);
        float pane=smoothstep(-aa,aa,min(toEdge.x,toEdge.y));
        float inner=smoothstep(.01,.038,min(toEdge.x,toEdge.y));
        float mullion=1.-smoothstep(.005,.019,abs(st.x-.5));
        float trim=max(1.-inner,mullion);
        vec3 r=reflect(-normalize(view),n);
        vec3 glass=mix(vec3(.087,.132,.135),mix(vec3(.091,.165,.161),skyColor(),smoothstep(-.17,.49,r.y)),.63);
        float curtain=1.-smoothstep(.042,.078,abs(st.x-.5)-(.128+.062*room));
        float lit=smoothstep(.51,.68,room)*night;
        float pleat=.87+.13*cos(112.*st.x+room*26.);
        vec3 drape=mix(vec3(.62,.54,.42),vec3(.89,.875,.79),room)*pleat;
        glass=mix(glass,drape,(1.-curtain)*.56);
        color=mix(plaster,vec3(.942,.929,.904),resort);
        color*=.85+.15*smoothstep(.0,.13,st.y)-.23*smoothstep(.67,1.,st.y);
        color=mix(color,mix(glass,vec3(.12,.115,.098),trim*.92),pane);
        float lamp=exp(-19.*length(st-vec2(.25+.37*room,.56)));
        vec3 kelvin=mix(vec3(1.,.51,.224),vec3(1.,.845,.617),hash(vec2(room,seed)));
        float spread=exp(-5.4*length(st-.5));
        emitted+=kelvin*lit*(pane*(1.-trim*.85)*(.27+.18*curtain+lamp+.16*st.y)*pleat+.33*spread);
        emitted+=vec3(.29,.144,.064)*night*resort*exp(-47.*length((st-vec2(.074,.583))*vec2(1.,.68)));
      }else if(part<.5){
        vec2 uv=vec2(vSite.x,vWorld.y)*.212;
        vec3 rock=texture2D(uRock,uv).rgb;
        float mortar=smoothstep(.88,.97,fract(uv.y*11.));
        color=rock*vec3(.91,.947,.96)*(.75+.25*smoothstep(0.,2.8,vSite.y))*(1.-.24*mortar);
      }else if(part<1.5){
        vec2 uv=atlasUV(vWorld.xz);
        color=mix(mix(vec3(.47,.47,.43),vec3(.86,.814,.74),seed),texture2D(uAtlas,uv).rgb,atlasWeight(uv)*.41);
      }else if(abs(part-2.)<.1||abs(part-4.)<.1){
        color=mix(vec3(.196,.204,.205),vec3(.659,.289,.147),smoothstep(.29,.52,seed));
        if(part>3.)color=vec3(.764,.314,.11);
        color*=.88+detail*(.12*cos(vSite.x*28.)+.079*sin(vSite.y*21.));
      }else if(abs(part-6.)<.1){
        if(vSite.y<.92 && fract(vSite.x*4.)>.08 && (vSite.y>.1&&abs(vSite.y-.53)>.021))discard;
        color=mix(vec3(.28,.276,.24),vec3(.737,.764,.72),step(.59,seed));
      }else if(abs(part-7.)<.1)color=vec3(.331,.245,.178);
      else if(abs(part-8.)<.1){
        float petals=smoothstep(.57,.72,noise(vWorld.zy*9.+vWorld.x*6.));
        color=mix(vec3(.131,.29,.135),vec3(.901,.231,.425),petals);
      }
      else color=mix(plaster,vec3(.975,.966,.922),.68);
      float occlusion=visibility(vWorld+n*.13);
      float aging=1.-detail*.11*noise(vWorld.xz*.78+vWorld.y*.5);
      color*=aging*daylight(vWorld,n,localLight(vWorld),occlusion);
      color=atmosphere(color+emitted,dist);
      gl_FragColor=vec4(skyPass(color,vWorld),1.);
    }`,
  });
  return new THREE.Mesh(geo,mat);
}

export function turbines(coast:Coast,sites:Sites,u:Uniforms){
  const group=new THREE.Group();
  const rotors:THREE.Mesh[]=[];
  if(sites[2].length){
    const material=new THREE.ShaderMaterial({
      uniforms:u,
      vertexShader:`varying vec3 vNormal; varying vec3 vWorld;
        void main(){
          vWorld=(modelMatrix*vec4(position,1.)).xyz;
          vNormal=mat3(modelMatrix)*normal;
          gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.);
        }`,
      fragmentShader:`${shared}
        ${landLight}
        varying vec3 vNormal; varying vec3 vWorld;
        void main(){
          vec3 n=normalize(vNormal);
          vec4 field=localLight(vWorld);
          field.g=max(field.g,.88);
          vec3 color=vec3(.942,.937,.9)*daylight(vWorld,n,field,1.);
          gl_FragColor=vec4(skyPass(atmosphere(color,length(cameraPosition-vWorld)),vWorld),1.);
        }`,
    });
    for(const [east,north] of sites[2]){
      const x=east/10,z=north/10,y=coast.sample(x,z,1);
      const tower=new THREE.Mesh(join([
        new THREE.CylinderGeometry(.87,1.52,45,12).translate(0,22,0),
        new THREE.BoxGeometry(2.8,2.1,4.4).translate(0,44.5,0),
      ]),material);
      tower.position.set(x,y,z);
      const blades:THREE.BufferGeometry[]=[new THREE.SphereGeometry(1.07,8,6)];
      for(let j=0;j<3;j++){
        const blade=new THREE.CylinderGeometry(.19,.89,18,6,3);
        blade.scale(1,1,.28);
        blade.translate(0,9.3,0);
        blade.rotateZ(j*TAU/3);
        blades.push(blade);
      }
      const rotor=new THREE.Mesh(join(blades),material);
      rotor.position.set(0,44.5,-2.62);
      tower.add(rotor);
      group.add(tower);
      rotors.push(rotor);
    }
  }
  return {group,step(dt:number){for (const rotor of rotors)rotor.rotation.z+=dt*Math.min(u.uWind.value*2.7,2.2);}};
}
