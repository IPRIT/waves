import * as THREE from 'three';
import { type Uniforms } from './sky';
import type { Coast } from './field';
import { surgeRise, withdrawalLevel } from './inundation';
import { bedElevation, clamp, localPhase, shoalingGroup, surfaceDisplacement, TAU, type WaveTrain } from './waveTrain';

const cells=432;
const samples=18;
const ringPoints=42;

export function sectionSpan(train: WaveTrain) {
  return Math.max(43,Math.min(510,1.56*train.breaker+26));
}

export function gridStep(train:WaveTrain) {
  const span=sectionSpan(train);
  return span>320?10:span>120?5:span>61?2:1;
}

export function depthAt(train:WaveTrain,metres:number){
  return Math.max(0,train.tide-bedElevation(train.line+metres,train.slope,train.terrace));
}

/** Cross-shore section normal to the central tangent, with metric grid. The
 * upper surface follows the actual WKB phase instead of a separate clock. */
export class Section {
  readonly group=new THREE.Group();
  readonly measure={visible:false,high:0,low:0,crestZ:0,troughZ:0};
  private wall:THREE.BufferGeometry;
  private rings:THREE.BufferGeometry;
  private markers:THREE.BufferGeometry;
  private vertices=new Float32Array((cells+1)*6);
  private bed=new Float32Array((cells+1)*2);
  private orbit=new Float32Array(samples*ringPoints*6);
  private points=new Float32Array(samples*3);
  constructor(private u:Uniforms,private coast:Coast){
    this.wall=new THREE.BufferGeometry();
    this.wall.setAttribute('position',dynamic(this.vertices));
    this.wall.setAttribute('aFloor',new THREE.BufferAttribute(this.bed,1).setUsage(THREE.DynamicDrawUsage));
    const indices:number[]=[];
    for(let i=0;i<cells;i++){
      const n=i*2;
      indices.push(n,n+1,n+2,n+1,n+2,n+3);
    }
    this.wall.setIndex(indices);
    u.uGrid={value:1};
    const material=new THREE.ShaderMaterial({
      uniforms:u, side:THREE.DoubleSide,
      vertexShader:`
        attribute float aFloor;
        varying float vBed;
        varying vec3 vWorld;
        void main(){
          vWorld=position;
          vBed=aFloor;
          gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
        }`,
      fragmentShader:`
        varying vec3 vWorld;
        varying float vBed;
        uniform float uTide,uLine,uGrid,uDay;
        uniform vec3 uSand;
        uniform sampler2D uFine;
        float rule(float x){
          return 1.-smoothstep(.0,max(.0001,fwidth(x)),abs(fract(x+.5)-.5));
        }
        void main(){
          float depth=uTide-vWorld.y;
          float d=-vWorld.z-uLine;
          float sediment=vBed-vWorld.y;
          float grain=texture2D(uFine,vWorld.zy*.21).r;
          vec3 sand=mix(uSand*.71,uSand*.28,smoothstep(.03,3.*uGrid,sediment))*(.77+.56*grain);
          vec3 water=mix(vec3(.114,.571,.559),vec3(.039,.226,.312),smoothstep(.0,4.6*uGrid,depth));
          vec3 col=mix(sand,water,1.-smoothstep(-.012,.012,sediment));
          float grid=.34*rule(depth/uGrid)+.17*rule(d/(uGrid*5.));
          grid*=1.-smoothstep(3.,7.,depth/uGrid);
          col=mix(col,vec3(.974,.992,.99),grid);
          col+=.36*vec3(1.)*(1.-smoothstep(.0,.075*uGrid,abs(sediment)));
          gl_FragColor=vec4(col*(.73+.27*uDay),1.);
        }`,
    });
    this.rings=new THREE.BufferGeometry();
    this.rings.setAttribute('position',dynamic(this.orbit));
    this.markers=new THREE.BufferGeometry();
    this.markers.setAttribute('position',dynamic(this.points));
    const layers=[
      new THREE.Mesh(this.wall,material),
      new THREE.LineSegments(this.rings,new THREE.LineBasicMaterial({color:0xffffff,transparent:true,opacity:.57})),
      new THREE.Points(this.markers,new THREE.PointsMaterial({color:0xffffff,size:4,sizeAttenuation:false})),
    ];
    for(const layer of layers){
      layer.frustumCulled=false;
      layer.layers.set(2);
      this.group.add(layer);
    }
    this.group.visible=false;
  }
  update(train:WaveTrain) {
    this.measure.visible=false;
    this.group.visible=this.u.uCut.value>.5;
    if(!this.group.visible)return;
    const span=sectionSpan(train);
    const clock=this.u.uClock.value;
    const time=this.u.uTime.value;
    this.u.uGrid.value=gridStep(train);
    for(let j=0;j<=cells;j++){
      const s=span*(j/cells*4.-1.6);
      const z=-(s+train.line);
      const floor=train.tsunami?this.coast.groundAt(0,z):bedElevation(-z,train.slope,train.terrace);
      let top=train.tide+surfaceDisplacement(train,time,clock,0,s);
      if(train.tsunami){
        const distance=this.coast.sample(0,z);
        top=withdrawalLevel(train,clock,distance,top);
        const {axis}=this.coast;
        const j=this.coast.cellIndex(z),n=axis.length;
        const k=j*n+((n-1)>>1);
        const path=this.u.uFloodPath.value.image.data;
        const a=THREE.DataUtils.fromHalfFloat(path[k]),b=THREE.DataUtils.fromHalfFloat(path[k+n]);
        const threshold=a+(b-a)*clamp((z-axis[j])/(axis[j+1]-axis[j]),0,1);
        const rise=surgeRise(train,this.u.uSurgeHead.value,threshold,-distance);
        if(rise>0)top=Math.max(top,train.tide+rise);
      }
      const i=6*j;
      this.vertices[i]=this.vertices[i+3]=0;
      this.vertices[i+1]=Math.max(floor,top)+.014;
      this.vertices[i+4]=-span*1.8;
      this.vertices[i+2]=this.vertices[i+5]=z;
      this.bed[2*j]=this.bed[2*j+1]=floor;
    }
    this.wall.attributes.position.needsUpdate=this.wall.attributes.aFloor.needsUpdate=true;
    // Pair each local peak with the trough immediately in front of it.
    // Avoid measuring the beach, a cropped crest, or two separate waves.
    let low=-1,score=-Infinity;
    for(let i=2;i<cells-1;i++){
      const s=-this.vertices[i*6+2]-train.line;
      if(s<.15||s>1.17*span)continue;
      const a=this.vertices[(i-1)*6+1],b=this.vertices[i*6+1],c=this.vertices[(i+1)*6+1];
      if(b<=a&&b<c)low=i;
      if(low<0||b<=a||b<c||b<=train.tide)continue;
      const trough=this.vertices[low*6+1];
      if(trough>=train.tide||b-trough<.08||this.bed[low*2]+.025>=trough)continue;
      const rating=(b-trough)/Math.max(train.height,.05)-.77*Math.abs(s/span-.52);
      if(rating>score){
        score=rating;
        this.measure.visible=true;
        this.measure.high=b;this.measure.low=trough;
        this.measure.crestZ=this.vertices[i*6+2];this.measure.troughZ=this.vertices[low*6+2];
      }
    }
    let used=0;
    for(let i=0;i<samples/2;i++){
      // The wind-wave orbits would hover above the exposed seabed.
      if(train.tsunami)break;
      const s=span*(.073+i*.098);
      const h=depthAt(train,s);
      const k=train.at(s,1);
      const angle=localPhase(train,0,s,clock,time);
      for(const row of [.32,.71]){
        if(h<.24||train.height<.06)continue;
        const kd=Math.min(20,k*h);
        const amplitude=train.at(s,2)*shoalingGroup(train,time,0,s);
        // Linear/Stokes orbits flatten towards the bed.
        const rx=clamp(amplitude*Math.cosh(kd*(1-row))/Math.sinh(kd),.0,span*.04);
        const ry=Math.min(h*.19,amplitude*Math.sinh(kd*(1-row))/Math.sinh(kd));
        for(let j=0;j<ringPoints*2;j++){
          const a=Math.ceil(j/2)*TAU/ringPoints;
          const q=(used*ringPoints*2+j)*3;
          this.orbit[q]=.045;
          this.orbit[q+1]=train.tide-h*row+ry*Math.cos(a);
          this.orbit[q+2]=-train.line-s+rx*Math.sin(a);
        }
        this.points[used*3]=.085;
        this.points[used*3+1]=train.tide-h*row+ry*Math.cos(angle);
        this.points[used*3+2]=-train.line-s+rx*Math.sin(angle);
        used++;
      }
    }
    this.rings.setDrawRange(0,used*2*ringPoints);
    this.markers.setDrawRange(0,used);
    this.rings.attributes.position.needsUpdate=this.markers.attributes.position.needsUpdate=true;
  }
}
function dynamic(a:Float32Array){
  return new THREE.BufferAttribute(a,3).setUsage(THREE.DynamicDrawUsage);
}
