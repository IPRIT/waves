import * as THREE from 'three';
import { BEACH_BY_ID as B } from '../../src/engine/beaches';
import { smooth,RAD } from '../../src/visuals/ocean/waveTrain';
import { storm } from './storm';
import { g,W,H,days,scale,mix,gate,opacity,dot,text,icon,logo,dec,time,shade,font,rect,mist,ink,number,mono } from './graphics';

const R=6378137, target=B.kata;
let render;
const cross=/* glsl */ `
uniform sampler2D planet,thailand,phuket,bay,beach;
uniform vec3 centre,east,north;
uniform float height,framing;
uniform vec2 pixels,home,area;
const float pi=3.14159265359;
float sq(float x){return x*x;}
float hash(vec2 p){
  vec3 p3=fract(p.xyx*.1031);p3+=dot(p3,p3.yzx+33.33);
  return fract((p3.x+p3.y)*p3.z);
}
vec3 layer(vec3 base,sampler2D pic,vec2 uv,float blend) {
  vec2 edge=min(uv,1.-uv);
  vec4 top=texture2D(pic,uv);
  return mix(base,top.rgb,top.a*smoothstep(.002,.059,min(edge.x,edge.y))*blend);
}
void main(){
  vec2 pos=(gl_FragCoord.xy-pixels*.5)/pixels.y-vec2(0.,framing);
  vec2 dir=pos/1.5;
  float obs=1.+height;
  float a=1.+dot(dir,dir);
  float c=height*(height+2.);
  float disc=1.-c*dot(dir,dir);
  float d=sqrt(max(0.,disc));
  float ray=c/(obs+d);
  vec3 globe=normalize(centre*(obs-ray)+ray*(east*dir.x+north*dir.y));
  float lon=atan(globe.x,globe.z);
  float lat=asin(globe.y);
  vec2 merc=vec2(.5+lon/(2.*pi),.5-log(tan(pi*.25+lat*.5))/(2.*pi));
  vec2 coord=vec2(lon,-lat)*180./pi;
  vec3 albedo=texture2D(planet,merc).rgb;
  float zoom=log2(1./height);
  albedo=layer(albedo,thailand,(merc*256.-vec2(195.,116.))/vec2(8.,10.),smoothstep(.75,3.8,zoom));
  albedo=layer(albedo,phuket,(coord-vec2(98.,-10.))/vec2(2.,4.),smoothstep(3.2,6.,zoom));
  albedo=layer(albedo,bay,(coord-area)/.182+.5,smoothstep(6.7,8.,zoom));
  albedo=layer(albedo,beach,(coord-home)/.07+.5,smoothstep(7.7,9.,zoom));
  vec3 sun=normalize(centre*.51+north*.54-east*.72);
  float beam=dot(sun,globe);
  float lit=smoothstep(-.21,.38,beam);
  vec3 earth=albedo*(.16+.75*lit+.39*max(0.,beam));
  earth+=vec3(.041,.114,.21)*(.78-.42*lit);
  float limb=1.-min(1.,d/sqrt(a));
  earth+=pow(limb,2.1)*vec3(.10,.36,.78)*(.35+.91*lit);
  earth+=exp(-d*19.)*vec3(.32,.68,1.)*lit;
  earth=mix(earth,albedo,smoothstep(2.,6.,zoom));
  vec2 skyPt=gl_FragCoord.xy/pixels.y;
  vec3 sky=mix(vec3(.009,.025,.055),vec3(.014,.064,.125),smoothstep(-.47,.69,pos.y));
  vec2 stars=skyPt*305.;
  sky+=.37*step(.9937,hash(floor(stars)))*exp(-dot(fract(stars)-.5,fract(stars)-.5)*29.);
  sky+=vec3(.045,.15,.426)*exp(-max(0.,-disc)*5.8)*(.24+.76*lit);
  sky+=vec3(.28,.65,.95)*exp(-max(0.,-disc)*54.)*(.25+.75*lit);
  float aa=max(.00001,fwidth(disc)*1.5);
  vec3 color=mix(sky,earth,smoothstep(-aa,aa,disc));
  gl_FragColor=vec4(color,1.);
}`;

// Project the same map catalogue as the app onto a sphere. The rational
// near root in the shader retains precision during the final 2 km descent.
export async function makeGlobe(bitmap){
  const grid=document.createElement('canvas');grid.width=grid.height=4096;
  const c=grid.getContext('2d',{alpha:false});
  await Promise.all(Array.from({length:16},async(_,i)=>{
    const x=i%4,y=Math.floor(i/4);
    c.drawImage(await bitmap('/atlas/planet-2-'+x+'-'+y+'.webp'),x*1024,y*1024);
  }));
  function tex(pic){
    const t=new THREE.Texture(pic);
    t.flipY=false;t.needsUpdate=true;t.anisotropy=4;return {value:t};
  }
  const geo=new THREE.PlaneGeometry(2,2);
  const scene=new THREE.Scene(),camera=new THREE.Camera();
  const r=new THREE.WebGLRenderer({antialias:false});r.setSize(W*scale,H*scale);
  const position=b=>({value:new THREE.Vector2(b.lon,-b.lat)});
  const uniforms={
    planet:tex(grid),pixels:{value:new THREE.Vector2(W*scale,H*scale)},height:{value:1},framing:{value:0},
    home:position(target),area:position(B['kata-noi']),
    centre:{value:new THREE.Vector3()},east:{value:new THREE.Vector3()},north:{value:new THREE.Vector3()}
  };
  await Promise.all(Object.entries({thailand:'andaman',phuket:'coast-99-8',bay:'kata-noi-region',beach:'kata'})
    .map(async([k,id])=>{uniforms[k]=tex(await bitmap('/atlas/'+id+'.webp'));}));
  scene.add(new THREE.Mesh(geo,new THREE.ShaderMaterial({uniforms,fragmentShader:cross,
    vertexShader:'void main(){gl_Position=vec4(position.xy,0.,1.);}'})));
  render=({lon,lat,h,shift})=>{
    const a=lon*RAD,b=lat*RAD;
    uniforms.height.value=h/R;uniforms.framing.value=shift;
    uniforms.centre.value.set(Math.sin(a)*Math.cos(b),Math.sin(b),Math.cos(a)*Math.cos(b));
    uniforms.east.value.set(Math.cos(a),0,-Math.sin(a));
    uniforms.north.value.set(-Math.sin(a)*Math.sin(b),Math.cos(b),-Math.cos(a)*Math.sin(b));
    r.render(scene,camera);g.drawImage(r.domElement,0,0,W,H);
  };
}
function orbit(t){
  const pan=smooth(0,5.75,t),island=smooth(5.2,9,t);
  const zoom=smooth(1.75,9.23,t),pin=smooth(11.25,14.61,t);
  const h=31700000*Math.exp(-.075*Math.min(t,9.18))*Math.pow(25400/15932575,zoom)*Math.pow(1520/25400,pin);
  const centerLon=mix(mix(87,98.316,pan),98.298,island);
  const centerLat=mix(mix(5,7.90,pan),7.808,island);
  return {lon:mix(centerLon,target.lon,pin),lat:mix(centerLat,target.lat,pin),h,
    shift:.049*(1-smooth(1.6,6,t))};
}
export function sphere(t){
  render(orbit(t));
}
function point(t,b){
  const {lon,lat,h,shift}=orbit(t);
  const a=(b.lon-lon)*RAD,beta=b.lat*RAD,theta=lat*RAD;
  const x=Math.cos(beta)*Math.sin(a);
  const y=Math.sin(beta)*Math.cos(theta)-Math.cos(beta)*Math.sin(theta)*Math.cos(a);
  const z=Math.sin(beta)*Math.sin(theta)+Math.cos(beta)*Math.cos(theta)*Math.cos(a);
  const k=1.5*H/(1+h/R-z);
  return [W/2+x*k,H*(.5-shift)-y*k];
}
export function fly(t,{curves,manual}){
  if(t<13)return {map:true};
  if(t>=22.5&&t<27.02)return {layers:[storm(1,t-22.5,manual,4.52)]};
  const u=smooth(12.27,20.56,t);
  const descend=smooth(18.15,23.72,t);
  const altitude=orbit(t).h*Math.pow(17/1520,u)*Math.pow(1.8/17,descend);
  const angle=mix(108,96,u)-14*descend;
  const pitch=mix(90,27,u)-20*descend;
  const range=altitude/Math.tan(pitch*RAD);
  const x=-(Math.sin(angle*RAD)*range)-61*u+(t-20.56)*4.45*u;
  const z=Math.cos(angle*RAD)*range-18*u;
  const cursor=9+5*smooth(16.96,20.58,t),hour=Math.round(cursor);
  return {map:t<14.56,layers:[{id:'kata',key:'fly',view:'aerial',f:curves.kata[hour],hour,cursor,elapsed:t-11.61,
    opacity:smooth(13.13,14.56,t),pose:()=>({x,y:altitude,z,yaw:angle*RAD,pitch:pitch*RAD,fov:36.87+23*u-7*descend})}]};
}
export function flyTitles(t,s){
  if(t<7.7){
    const [x,y]=point(t,target);
    opacity(gate(t,.42,7.44,.55),()=>{
      const p=(t*.68)%1;
      dot(x,y,15+58*p,null,'rgba(255,255,255,'+(.78-.78*p)+')',3);
      dot(x,y,12,'white','#ffffff6b',10);
    });
    opacity(1-smooth(1.48,2.1,t),()=>logo(540,218,75));
    opacity(1-smooth(3.24,4.04,t),()=>{
      shade(H,1065,.85,'2,9,19');
      text('Брать доску?',540,1477,111,510,'#fff','center',-.054);
      text('Прогноз волн в Таиланде',540,1568,48,485,'#e1f3ff','center');
    });
    opacity(gate(t,4.2,7.69,.55),()=>{
      shade(H,907,.74);
      text('ПХУКЕТ',87,1316,42,485,'#ebfbff','left',.11,mono);
      text('А где поплавать?',80,1454,99,510,'white','left',-.052);
    });
    return;
  }
  if(t<14){
    opacity(gate(t,7.79,11.86,.51),()=>{
      shade(0,562,.68);
      text('За мысом может',75,240,78,540);
      text('быть тише',75,330,78,540);
    });
    ['karon','kata','kata-noi','nai-harn','ya-nui'].forEach((id,i)=>{
      const [x,y]=point(t,B[id]);
      const active=id==='kata';
      const a=gate(t,7.98+i*.12,active?13.54:11.81,.46);
      opacity(a,()=>{
        dot(x,y,active?19:13,active?'#fff':'#9ce4f9','#091d32b5',4);
        const dir=i%2?-1:1;
        const pulse=(t*.67)%1;
        if(active)dot(x,y,22+75*pulse,null,'rgba(255,255,255,'+(1-pulse)+')',4);
        font(43,550);
      const name=B[id].nameRu+' · '+dec(days[id][9].p50M)+' м',w=g.measureText(name).width+67;
        const px=dir<0?x-44-w:x+44;
        rect(px,y-41,w,82,41,active?'white':'#031b26bd','#ffffff55');
        text(name,px+w/2,y+15,43,550,active?ink:'white','center');
      });
    });
    return;
  }
  const k=gate(t,14.59,22.49,.62);
  if(k>0)opacity(k,()=>{
    shade(0,776,.66);shade(H,854,.83);
    icon('pin',112,209,59);
    text('Ката',161,238,82,570);
    text('Пхукет',88,307,45,470,'#ffffffea');
    opacity(gate(t,14.58,18.16,.41),()=>text('Посмотрите на прибой',82,437,76,555));
    opacity(gate(t,18.16,22.48,.41),()=>text('А если приехать позже?',82,437,73,555));
    const f=s.layers[0].f;
    text('Прогноз волн',84,1225,47,520);
    number(76,1388,f.p50M,176);
    const selected=s.layers[0].cursor;
    mist(74,1453,914,134,67,.4);
    const u=h=>144+(h-8)*110.5;
    for(let i=8;i<=15;i++){
      text(String(i).padStart(2,'0'),u(i),1538,43,535,'white','center');
    }
    g.save();
    rect(u(selected)-55,1464,110,112,55,'white');g.clip();
    for(let i=8;i<=15;i++)text(String(i).padStart(2,'0'),u(i),1538,43,535,ink,'center');
    g.restore();
    text(time(s.layers[0].hour),952,1372,82,430,'white','right',-.05);
  },0,19*(1-k));
  opacity(gate(t,15.2,22.49),()=>{
    icon('box',803,215,48);text('3D-модель',843,229,37,500);
  });
  const a=smooth(27.02,27.77,t);
  opacity(a,()=>{
    shade(H,854,.73);
    logo(540,1332,110);
    text('Выберите пляж и час',540,1472,59,485,'#fff','center');
  },0,29*(1-a));
}
