import { __iconNode as waves } from 'lucide-react/icons/waves';
import { __iconNode as wind } from 'lucide-react/icons/wind';
import { __iconNode as clock } from 'lucide-react/icons/clock-3';
import { __iconNode as tideUp } from 'lucide-react/icons/arrow-up-from-line';
import { __iconNode as tideDown } from 'lucide-react/icons/arrow-down-to-line';
import { __iconNode as pin } from 'lucide-react/icons/map-pin';
import { __iconNode as sun } from 'lucide-react/icons/sun';
import { __iconNode as box } from 'lucide-react/icons/box';
import { __iconNode as map } from 'lucide-react/icons/map';
import { __iconNode as arrow } from 'lucide-react/icons/chevron-down';
import { smooth,clamp } from '../../src/visuals/ocean/waveTrain';

export let g,W,H,days,scale;
const glyphs={waves,wind,clock,tideUp,tideDown,pin,sun,box,map,arrow};
const icons=Object.fromEntries(Object.entries(glyphs).map(([k,nodes])=>{
  const path=new Path2D();
  for(const [type,attrs] of nodes){
    if(type==='circle'){path.moveTo(+attrs.cx + +attrs.r,+attrs.cy);path.arc(+attrs.cx,+attrs.cy,+attrs.r,0,Math.PI*2);}
    if(type==='path')path.addPath(new Path2D(attrs.d));
    if(type==='polyline')path.addPath(new Path2D('M'+attrs.points));
  }
  return [k,path];
}));
export const mix=(a,b,t)=>a+(b-a)*t;
export const dec=(num,n=1)=>num.toFixed(n).replace('.',',');
export const time=h=>String(Math.floor(h)).padStart(2,'0')+':00';
export const gate=(t,a,b,d=.42)=>smooth(a,a+d,t)*(1-smooth(b-d,b,t));
export const ink='#102629';
export const ui='-apple-system, BlinkMacSystemFont, system-ui, sans-serif';
export const mono='"SF Mono", Menlo, monospace';
export function configure({ctx,width,height,curves}){
  g=ctx;W=width;H=height;days=curves;scale=g.canvas.width/W;
  g.imageSmoothingQuality='high';
}
export function opacity(a,callback,x=0,y=0){
  if(a<.001)return;
  g.save();g.translate(x,y);g.globalAlpha*=clamp(a,0,1);callback();g.restore();
}
export function font(size,weight=500,tracking=-.032,family=ui){
  g.font=weight+' '+size+'px '+family;
  g.letterSpacing=(tracking*size*(tracking < 0 ? .42 : 1))+'px';
  g.textBaseline='alphabetic';
}
export function text(str,x,y,size,weight=500,color='#fff',align='left',tracking=-.032,family=ui){
  font(size,weight,tracking,family);
  g.textAlign=align;g.fillStyle=color;g.fillText(str,x,y);
  return g.measureText(str).width;
}
export function icon(name,cx,cy,size,color='#fff',stroke=1.85){
  g.save();g.translate(cx-size/2,cy-size/2);g.scale(size/24,size/24);
  g.lineJoin=g.lineCap='round';g.lineWidth=stroke;g.strokeStyle=color;g.stroke(icons[name]);g.restore();
}
export function dot(x,y,r,c,outline,sw=2){
  g.beginPath();g.arc(x,y,r,0,Math.PI*2);
  if(c){g.fillStyle=c;g.fill();}
  if(outline){g.strokeStyle=outline;g.lineWidth=sw;g.stroke();}
}
export function line(x1,y1,x2,y2,c='#fff',sw=2){
  g.beginPath();g.moveTo(x1,y1);g.lineTo(x2,y2);g.strokeStyle=c;g.lineWidth=sw;g.stroke();
}
export function rect(x,y,w,h,r,c,outline,sw=1.4){
  g.beginPath();g.roundRect(x,y,w,h,r);
  if(c){g.fillStyle=c;g.fill();}
  if(outline){g.strokeStyle=outline;g.lineWidth=sw;g.stroke();}
}
export function shade(y0,y1,amount=.72,color='2,26,32'){
  const grad=g.createLinearGradient(0,y0,0,y1);
  grad.addColorStop(0,'rgba('+color+','+amount+')');
  grad.addColorStop(.55,'rgba('+color+','+amount*.48+')');
  grad.addColorStop(1,'rgba('+color+',0)');
  g.fillStyle=grad;g.fillRect(0,y0,W,y1-y0);
}
export function mist(x,y,w,h,r=h/2,dark=.52){
  g.save();
  // Local backdrop blur, limited to the chip bounds. Draw the untouched
  // canvas through the same clipping path before adding glass and the rim.
  rect(x,y,w,h,r);
  g.clip();
  const a=g.globalAlpha;
  if(a>.08){
    const tr=g.getTransform();
    g.resetTransform();
    const nx=Math.floor(x*tr.a+tr.e-48),ny=Math.floor(y*tr.d+tr.f-48);
    const nw=Math.ceil(w*tr.a+96),nh=Math.ceil(h*tr.d+96);
    g.filter='blur('+Math.round(22*scale)+'px) saturate(155%)';
    g.drawImage(g.canvas,nx,ny,nw,nh,nx,ny,nw,nh);
  }
  g.restore();
  const grad=g.createLinearGradient(x,y,x+.22*h,y+h);
  grad.addColorStop(0,'rgba(40,64,69,'+dark+')');grad.addColorStop(1,'rgba(8,28,30,'+(dark+.065)+')');
  rect(x,y,w,h,r,grad,'#ffffff60',1.8);
}
export function logo(cx,cy,size=98,color='#fff'){
  font(size,650,-.055);
  const w=g.measureText('Waveorbis').width;
  const x=cx-(w+1.57*size)/2;
  icon('waves',x+.64*size,cy,1.34*size,color,2.4);
  text('Waveorbis',x+size*1.57,cy+.35*size,size,650,color,'left',-.055);
}
export function number(x,y,h,size=178,color='#fff'){
  const str=dec(h);
  const w=text(str,x,y,size,340,color,'left',-.067);
  return w+text('м',x+w+.12*size,y,size*.49,385,color);
}
export function location(str,x=76,y=175,size=41){
  font(size,600);
  const w=g.measureText(str).width+size*3.22;
  mist(x,y,w,size*2.08);
  icon('pin',x+.96*size,y+1.04*size,1.04*size);
  text(str,x+1.73*size,y+1.38*size,size,585);
  icon('arrow',x+w-.88*size,y+size*1.04,size*.81);
  return w;
}
export function segmented(labels,selected,x,y,w,h,fs=36){
  mist(x,y,w,h);
  const dx=(w-16)/labels.length;
  const paint=color=>labels.forEach((v,i)=>
    text(v,x+8+dx*(i+.5),y+h/2+fs*.35,fs,560,color,'center'));
  paint('#fff');
  g.save();
  rect(x+8+dx*selected,y+8,dx,h-16,h/2,'#fff');
  g.clip();paint(ink);g.restore();
}
export function timeline(day,hour,x,y,w,h,begin=6,end=18){
  const max=Math.max(...day.slice(begin,end+1).map(f=>f.p50M));
  const min=Math.min(...day.slice(begin,end+1).map(f=>f.p50M));
  const X=i=>x+w*(i-begin)/(end-begin);
  const Y=i=>y+h*(.86-.65*(day[i].p50M-min)/Math.max(.25,max-min));
  const points=new Path2D();
  for(let i=begin;i<=end;i++){
    if(i===begin)points.moveTo(X(i),Y(i));
    else points.lineTo(X(i),Y(i));
    line(X(i),y+h-11,X(i),y+h+1,'#ffffff68',1.8);
    if((i-begin)%3===0)text(time(i),X(i),y+h+48,30,490,'#ffffffde','center',-.02);
  }
  const grad=g.createLinearGradient(0,y,0,y+h);
  grad.addColorStop(0,'#ffffff8c');grad.addColorStop(1,'#ffffff04');
  g.strokeStyle='#fffffff2';g.lineJoin=g.lineCap='round';g.lineWidth=4;g.stroke(points);
  points.lineTo(x+w,y+h);points.lineTo(x,y+h);points.closePath();g.fillStyle=grad;g.fill(points);
  const xf=X(hour),i=Math.floor(hour),yf=mix(Y(i),Y(Math.min(i+1,end)),hour-i);
  line(xf,y,xf,y+h,'#fff',3.3);
  dot(xf,yf,23,'#ffffff45');dot(xf,yf,14,'white');
}
export function labelIcon(name,str,x,y,s=40){
  icon(name,x+s*.54,y-.34*s,1.15*s);text(str,x+1.38*s,y,s,505,'#fffffff5','left',-.018);
}
