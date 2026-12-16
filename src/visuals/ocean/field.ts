import type { BeachProfile } from '../../types/waves';
import { PHUKET, relativePoint } from './sectors';
import { bedElevation, clamp, smooth } from './waveTrain';

export const HALF = 192;
export const SIDE = HALF * 2 + 1;
export const CELLS = SIDE * SIDE;
export { localToLngLat } from './sectors';


export function sectorMetres(index:number){
  const a=Math.abs(index),b=Math.max(a-190,0),c=Math.max(a-260,0);
  return Math.sign(index)*(2*a+.16*b*b+8.46*c*c);
}
export function sectorGrid(m:number){
  const d=Math.abs(m);
  const i=d<=380 ? d*.5 : d<=1304 ? 190+(Math.sqrt(1+.16*(d-380))-1)/.16
      : 260+(Math.sqrt(148.84+8.62*(d-1304))-12.2)/8.62;
  return clamp(288+Math.sign(m)*i,0,575.999);
}

export function metres(index: number) {
  const a = Math.abs(index);
  const b = Math.max(a - 100, 0), c = Math.max(a - 160, 0);
  return Math.sign(index) * (a * 2 + .15 * b * b + 6.45 * c * c);
}

export function grid(m: number) {
  const d = Math.abs(m);
  const i = d <= 200 ? d / 2 : d <= 860
    ? 100 + (Math.sqrt(1 + .15 * (d - 200)) - 1) / .15
    : 160 + (Math.sqrt(100 + 6.6 * (d - 860)) - 10) / 6.6;
  return clamp(HALF + Math.sign(m) * i, 0, SIDE - 1.001);
}

export const coastUV = /* glsl */ `
float axisAt(float m) {
  float d=abs(m);
  if(textureSize(uTerrain,0).x>400){
    float cell=d<=380.?d*.5:d<=1304.?
      190.+(sqrt(1.+.16*(d-380.))-1.)/.16:
      260.+(sqrt(148.84+8.62*(d-1304.))-12.2)/8.62;
    return (288.5+sign(m)*cell)/577.;
  }
  float i=d<=200. ? d*.5 : d<=860. ?
    100.+(sqrt(1.+.15*(d-200.))-1.)/.15 :
    160.+(sqrt(100.+6.6*(d-860.))-10.)/6.6;
  return (192.5+sign(m)*i)/385.;
}
vec2 coastUV(vec2 p){return vec2(axisAt(p.x),axisAt(p.y));}
`;

// The brackish outlet occupies the same mapped polygon as the lake. Interpolate
// a single bank-to-bank section across its lower end, including a sand sill.
// Positions in beach coordinates follow OSM way 871521699. The sill elevation
// and width are estimates and are not measurements of the changing sand bar.
export function outletCentre(z:number) {
  const d=clamp(z,-18,110);
  return -242+.179*d+.00329*d*d+2.54*Math.sin(.072*d-.31);
}
export function outletWidth(z:number) {
  return 7.1+2.1*smooth(0,37,z)+8.7*smooth(68,105,z)+3.5*(1-smooth(-14,6,z));
}

/** Reconstruct a signed-distance surface and the DEM. The local shore width is
 * derived from mapped sand, with the site profile as a fallback for unmapped stretches.
 * RGBA = distance to sea edge (+water), bed, sand weight, lagoon/reef mask. */
export class Coast {
  readonly data:Float32Array;
  readonly axis:Float32Array;
  private cell:(m:number)=>number;
  geometry?:PackedGround;
  constructor(public readonly beach: BeachProfile, bytes: ArrayBuffer, prepared?:PackedGround) {
    const tag=bytes.byteLength>=4?new DataView(bytes).getUint32(0):0;
    const bare=tag===0x53573035||tag===0x53573036;
    const rich=tag===0x53573036||tag===0x53573033;
    const HALF=rich?288:192,SIDE=HALF*2+1,CELLS=SIDE*SIDE;
    if(bytes.byteLength!==4+CELLS*5||(!rich&&!bare&&tag!==0x53573031))throw Error('Unsupported coast grid');
    const scale=rich?sectorMetres:metres;
    this.cell=rich?sectorGrid:grid;
    this.axis=Float32Array.from({length:SIDE},(_,i)=>scale(i-HALF));
    if(prepared){
      this.data=prepared.field;
      this.geometry=prepared;
      return;
    }
    this.data=new Float32Array(CELLS*4);
    const wild=beach.id.startsWith('pk');
    const words = new Int16Array(bytes, 4, CELLS * 2);
    const flags = new Uint8Array(bytes, 4 + CELLS * 4);
    const field = this.data;
    const profile = beach.coastalGeometry;
    const defaultWidth = clamp(profile.beachWidthM, 15, 75);

    const coastalSand = new Float32Array(CELLS);
    const lake = new Float32Array(CELLS);
    for (let j = 0; j < SIDE; j++) {
      let d = 0, y = 0;
      for (let i = 0; i < SIDE; i++) {
        const k = j * SIDE + i;
        d += words[k];
        y += words[k + CELLS];
        field[4*k] = d / 16;
        field[4*k+1] = y / 8;
        if (flags[k] === 1) coastalSand[k] = 1;
        if (flags[k] === 2) lake[k] = 1;
      }
    }

    // Only smooth the material transition. Do not erode small islands or move
    // the coastline by blurring the actual distance field.
    const softSand = blur(coastalSand, 3);
    // The limit of mapped sand marks a change of material. Spread the
    // transition back to the DEM across the backshore, separately from
    // that texture mask. Tree crowns in the DEM otherwise form a wall.
    const sandDistance = featureDistance(coastalSand,this.axis);
    const softLake = blur(lake, 1);
    const softDEM = blurPlane(field, 1);
    const nearMap = sandDistance[HALF * SIDE + HALF] < 32;
    // OSM way 379889797 is the narrow ridge between the two coves at
    // Ya Nui. The source DEM averages the ridge and sea in the same pixel.
    // Use this same geographic anchor in adjacent sectors. Relief is estimated.
    const [lon,lat,heading]=PHUKET['ya-nui'];
    const [yaX,yaZ]=relativePoint(beach,lon,lat);
    const yaAngle=(beach.facingDeg-heading)*Math.PI/180;
    const cos=Math.cos(yaAngle),sin=Math.sin(yaAngle);
    const aroundYa=Math.hypot(yaX,yaZ)<1800;
    const karst = profile.leftHeadland.rockType === 'limestone_karst' ||
      profile.rightHeadland.rockType === 'limestone_karst';
    for (let j = 0; j < SIDE; j++) {
      const z = this.axis[j];
      for (let i = 0; i < SIDE; i++) {
        const k = j * SIDE + i, a = k * 4;
        const x = this.axis[i];
        // Preserve the mapped bay; resolve beach cusps below the OSM
        // point spacing. All passes, including the solver, share this field.
        const delta=1.09*Math.sin(x*.077+.54*Math.cos(x*.023))+.53*Math.cos(x*.176+.81)
          +.22*Math.sin(x*.312+2.7)+.085*Math.cos(x*.68);
        const d = field[a]+delta*(1-smooth(24,78,Math.abs(field[a])))*smooth(1,24,Math.abs(x));
        field[a]=d;
        const inland = Math.max(0, -d);
        const dem = Math.max(0, field[a+1] * .68 + softDEM[k] * .32);
        const inLake = softLake[k];
        const central=1-smooth(370,820,Math.max(Math.abs(x),Math.abs(z)));
        const mapped = coastalSand[k]+(Math.min(1,softSand[k]*2.4)-coastalSand[k])*central;
        const near = 1 - smooth(nearMap ? 45 : 110, nearMap ? 150 : 380, Math.abs(x));
        const inBeach = (1 - smooth(defaultWidth * .76, defaultWidth, inland)) * near
          * (1 - smooth(45, 80, Math.abs(d + z)));
        // A synthetic beach must not extend across mapped rock, small
        // capes or the next inlet just because they share a local x range.
        const fallback=!wild&&!nearMap;
        // Mapped beach polygons normally stop at the survey coastline. Carry
        // their substrate down the shoreface through the entire tidal range.
        // Compare L1 patch distance with the diagonal distance to shore. This
        // also works at secondary coves and on curved inlet banks.
        const adjacentSand=1-smooth(3,14, sandDistance[k]-1.42*Math.max(0,d));
        const foreshoreSand=adjacentSand*smooth(-6,-1,d);
        const sand = Math.max(mapped,foreshoreSand, fallback?inBeach:0);
        const shore = Math.max(sand, (fallback?near:0) * (1 - smooth(5, 28, inland)));
        const isCliff = karst && dem >= 18 && shore < .3;
        // SW05/06 contain the already corrected ground estimate. Applying
        // a second canopy subtraction would cut through road beds.
        const natural=bare?Math.max(.26,dem):Math.max(2.6,dem-Math.min(5,dem*.23));
        const limit = isCliff ? 4.3 : .94;
        const land = Math.min(natural, inland * limit);
        const foreshore = bedElevation(d, beach.tanBeta, beach.id === 'nai-harn');
        const shoulder=1-smooth(.2,32,sandDistance[k]);
        const soft = Math.max(smooth(0,1,shore),shoulder)*(1-smooth(38,105,inland));
        const approach = Math.min(land,Math.max(foreshore,0)+inland*inland*.0026);
        const dune = Math.min(foreshore,3.8+.027*inland);
        let height = d >= 0 ? foreshore : (approach+(land-approach)*smooth(31,130,inland))*(1-soft)+dune*soft;
        if(d>0&&d<180&&flags[k]!==3){
          // A rocky promontory does not continue the low-tide sand terrace.
          // The scarp is an estimate. Preserve the mapped zero contour and
          // blend back to the regional slope beyond the rocky apron.
          const headland=(1-sand)*smooth(9,39,sandDistance[k]-1.09*d);
          const drop=(1-Math.exp(-.132*d))*(1-smooth(29,179,d));
          height-=headland*drop*(karst?6.7:4.7);
        }
        if(!isCliff&&inland>0&&inland<55)height=Math.min(height,Math.max(dune,.001)+Math.max(0,inland-20)*.17);
        if(isCliff)height=land*(1-soft)+dune*soft;
        if(inland>0&&inland<55&&!isCliff&&shore<.65&&dem>3){
          const rocky=(1-shoulder)*(1-smooth(.02,.65,shore))*smooth(3,14,dem)*(1-smooth(17,45,inland));
          height+=Math.max(0,Math.min(land,.48*inland)-height)*rocky;
        }
        field[a+2] = sand;
        field[a+3] = flags[k] === 3 ? -1 : inLake;
        if(aroundYa&&Math.abs(z-yaZ)<86&&Math.abs(x-yaX)<86){
          const east=(x-yaX)*cos-(z-yaZ)*sin;
          const south=(x-yaX)*sin+(z-yaZ)*cos;
          const ridge=smooth(-55,-35,south)*(1-smooth(-24,-5,south))*smooth(24,38,east)*(1-smooth(55,69,east));
          const r=east-46+.11*(south+28);
          const peak=6.9-.017*r*r-.004*(south+28)**2+.36*Math.sin(.53*east-.72*south);
          height+=Math.max(0,Math.min(.83*inland,peak)-height)*ridge;
          field[a+2]*=1-ridge;
        }
        if(beach.id==='nai-harn'){
          if(inLake>.01)height+=(-.94-height)*smooth(.01,.95,inLake);
          if(x<-123&&x>-313&&z>-31&&z<126){
            const r=Math.abs(x-outletCentre(z))/outletWidth(z);
            const reach=smooth(-31,-13,z)*(1-smooth(88,126,z));
            // Erase the previous rasterised lagoon on both banks before
            // cutting the channel. The water material is a single free surface.
            const bank=clamp(foreshore,0,2.52)+.088*Math.sin(.117*x+.19*z);
            const landWeight=reach*smooth(.0,7.,inland);
            const sill=.124-.59*smooth(9,53,z)-.48*smooth(62,95,z);
            const floor=sill+.38*r*r;
            const channel=1-smooth(.86,1.93,r);
            const beachBand=1-smooth(2.15,3.8,r);
            const carved=bank+(Math.min(bank,floor)-bank)*channel;
            height+=(carved-height)*landWeight;
            field[a+3]*=1.-reach;
            field[a+2]=Math.max(sand,reach*Math.max(beachBand,inLake));
          }
        } else if (inLake>.01) height+=(1.25-height)*smooth(.02,.75,inLake);
        field[a+1] = height;
      }
    }
  }

  cellIndex(distance:number){return Math.floor(this.cell(distance));}

  sample(x: number, z: number, component = 0) {
    const u = this.cell(x), v = this.cell(z), SIDE=this.axis.length;
    const i = Math.floor(u), j = Math.floor(v);
    const a = u - i, b = v - j;
    const idx = 4 * (j * SIDE + i) + component;
    const second = idx + 4 * SIDE;
    const f = this.data;
    return (1-b) * (f[idx]*(1-a) + f[idx+4]*a) + b * (f[second]*(1-a) + f[second+4]*a);
  }

  /** Height of the rendered triangle, not a bilinear blend of four
   * corners. Keep the diagonal choice in sync with packGround(). */
  groundAt(x:number,z:number){
    const n=this.axis.length;
    const i=Math.floor(this.cell(x)),j=Math.floor(this.cell(z));
    const a=clamp((x-this.axis[i])/(this.axis[i+1]-this.axis[i]),0,1);
    const b=clamp((z-this.axis[j])/(this.axis[j+1]-this.axis[j]),0,1);
    const k=4*(j*n+i)+1;
    const nw=this.data[k],ne=this.data[k+4],sw=this.data[k+4*n],se=this.data[k+4*n+4];
    if(Math.abs(nw-se)<Math.abs(ne-sw)){
      return b>a ? nw*(1-b)+sw*(b-a)+se*a : nw*(1-a)+ne*(a-b)+se*b;
    }
    return a+b<=1 ? nw*(1-a-b)+ne*a+sw*b : se*(a+b-1)+ne*(1-b)+sw*(1-a);
  }

  /** Find a seaward-facing intersection near the central beach, in local metres. */
  shoreAt(x: number, offset = 0) {
    let z = -offset;
    for (let i = 0; i < 6; i++) {
      const error = this.sample(x,z) - offset;
      z += clamp(error, -60, 60);
      if (Math.abs(error) < .02) break;
    }
    return z;
  }
}

/** Distance to the nearest mapped patch in local axis metres (L1), with
 * changing sample pitch. Use a longer seaward search than the tidal flat. */
function featureDistance(mask:Float32Array,axis:Float32Array){
  const out=new Float32Array(mask.length);
  const n=axis.length;
  for(let offset=0;offset<n*n;offset+=n){
    let distance=Infinity;
    for(let i=0;i<n;i++){
      if(mask[offset+i])distance=-axis[i];
      out[offset+i]=Math.min(320,axis[i]+distance);
    }
    distance=Infinity;
    for(let i=n-1;i>=0;i--){
      if(mask[offset+i])distance=axis[i];
      out[offset+i]=Math.min(out[offset+i],distance-axis[i]);
    }
  }
  for(let j=1;j<n;j++){
    const dz=axis[j]-axis[j-1];
    for(let k=j*n;k<(j+1)*n;k++)out[k]=Math.min(out[k],out[k-n]+dz);
  }
  for(let j=n-2;j>=0;j--){
    const dz=axis[j+1]-axis[j];
    for(let k=j*n;k<(j+1)*n;k++)out[k]=Math.min(out[k],out[k+n]+dz);
  }
  return out;
}

function blurPlane(field: Float32Array, channel: number) {
  return blur(Float32Array.from({length: field.length/4}, (_, i) => field[i * 4 + channel]), 1);
}

function blur(src: Float32Array, passes: number) {
  const CELLS=src.length,SIDE=Math.sqrt(CELLS);
  const buf = new Float32Array(src.length);
  for (let n = 0; n < passes; n++) {
    for (let j = 1; j < SIDE - 1; j++) {
      for (let k = j * SIDE + 1; k < (j + 1) * SIDE - 1; k++) {
        buf[k] = (src[k-1] + src[k+1] + 2 * src[k]) * .25;
      }
    }
    for (let k = SIDE; k < CELLS-SIDE; k++) src[k] = (buf[k-SIDE]+buf[k+SIDE]+2*buf[k]) * .25;
  }
  return src;
}

export interface PackedGround{
  shoreCount:number;
  field:Float32Array;
  position:Float32Array;
  normal:Float32Array;
  biome:Float32Array;
  index:Uint32Array;
  texels:Uint16Array;
}
