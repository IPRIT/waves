import { flow } from './shallows';
import * as THREE from 'three';
import { coastUV } from './coast';
import { shared, type Uniforms } from './sky';
import { inundation } from './inundation';

/** Persistent shoreline film in beach coordinates. R=foam, G=wet sand, B=film, A=highest run-up since the last forecast change.
 * Run at a fixed maximum rate independent of display refresh. Backtrace the
 * sheet along the local downhill vector as the tongue withdraws. */
export class Swash {
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  private a:THREE.WebGLRenderTarget;
  private b:THREE.WebGLRenderTarget;
  private mesh:THREE.Mesh<THREE.PlaneGeometry,THREE.ShaderMaterial>;
  private elapsed = 0;
  private dt = {value:0};
  private clear = {value:1};
  private drying = {value:0};
  private age = 0;
  reset() { this.clear.value=1; this.age=0; }
  constructor(private u:Uniforms, mobile:boolean){
    const w=mobile?512:1024;
    this.a=new THREE.WebGLRenderTarget(w,Math.round(.35*w),{depthBuffer:false});
    this.b=this.a.clone();
    this.mesh=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
      uniforms:{...u,uDt:this.dt,uClear:this.clear,uDry:this.drying}, depthTest:false,depthWrite:false,
      vertexShader:`varying vec2 vUV;void main(){vUV=uv;gl_Position=vec4(position.xy,0.,1.);}`,
      fragmentShader:`${shared}
${flow}
        ${coastUV}
        ${inundation}
        uniform sampler2D uDrain;
        uniform float uDt,uClear,uDry;
        varying vec2 vUV;
        void main(){
          vec2 extent=drainSpan();
          vec2 p=(vUV-.5)*extent;
          vec2 uv=coastUV(p);
          float d=texture2D(uTerrain,uv).r-uLine;
          vec2 h=vec2(1./float(textureSize(uTerrain,0).x),0.);
          vec2 downhill=vec2(texture2D(uTerrain,uv+h.xy).x-texture2D(uTerrain,uv-h.xy).x,
            texture2D(uTerrain,uv+h.yx).x-texture2D(uTerrain,uv-h.yx).x);
          downhill/=max(.1,length(downhill));
          vec4 trail=texture2D(uDrain,vUV)*(1.-uClear);
          vec3 history=trail.rgb;
          float run=runup(p,d+uLine);
          float t=uClock+uKx*p.x+frontOffset(p.x)+arrivalOffset(p.y,d+uLine);
          float pulse=cos(t-.13);
          float surge=inlandBore(p,d+uLine,uv).x;
          float rise=surge>.0?max(run*uFace,surge):run*uFace;
          float dip=uTsunami>.5?withdrawal(d+uLine)*(1.-smoothstep(.05,.4,texture2D(uTerrain,uv).a)):0.;
          if(dip>.0)rise=withdrawalLevel(dip,uTide+rise)-uTide;
          float distance=(uTide+rise-texture2D(uTerrain,uv).y)/max(.03,uFace);
          vec4 resolved=texture2D(uFlow,flowUV(p));
          float blend=flowAmount(p,max(.0,uTide-texture2D(uTerrain,uv).y));
          blend*=1.-smoothstep(.0,.24,dip);
          float wet=max(smoothstep(-.14,.32,distance),smoothstep(.002,.06,resolved.r)*blend);
          vec3 breakup=texture2D(uFoam,p*.081).rgb;
          float returnSpeed=(.63+.8*breakup.r+.42*breakup.b)*(1.-wet);
          vec2 back=downhill*(returnSpeed-1.6*pulse*wet)+vec2(.13*(breakup.g-.5),0.);
          back=mix(back,resolved.gb/max(.04,resolved.r),wet*blend);
          vec3 carried=texture2D(uDrain,vUV-back*uDt/extent).rgb*(1.-uClear);
          float bore=(1.-smoothstep(.0,1.8,abs(distance)))*smoothstep(.035,.38,uH);
          float foam=max(mix(bore*(.62+.72*breakup.b),resolved.a,blend),carried.r*exp(-uDt*.83));
          float damp=max(wet,history.g-uDt*.094);
          float film=max(wet,max(.93*history.b,carried.b)*exp(-uDt*(.28+.47*breakup.r))-.061*uDt);
          float highest=max(smoothstep(.15,.83,wet),max(0.,trail.a-uDry));
          gl_FragColor=vec4(foam,damp,film,highest);
        }`
    }));
    this.scene.add(this.mesh);
    u.uDrain.value=this.a.texture;
  }
  update(renderer:THREE.WebGLRenderer,dt:number){
    this.elapsed+=dt;
    if(this.elapsed<1/31)return;
    this.age+=this.elapsed;
    // One quantisation step at a time avoids losing the decay in RGBA8.
    this.drying.value=this.age>=1?1/255:0;
    this.age%=1;
    this.dt.value=Math.min(.13,this.elapsed);
    this.elapsed=0;
    renderer.setRenderTarget(this.b);
    renderer.render(this.scene,this.camera);
    renderer.setRenderTarget(null);
    const tmp=this.a;
    this.a=this.b;
    this.b=tmp;
    this.u.uDrain.value=this.a.texture;
    this.clear.value=0;
  }
  dispose(){
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.a.dispose();
    this.b.dispose();
  }
}
