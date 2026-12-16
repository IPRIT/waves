import { addProtocol, type StyleSpecification, type ImageSourceSpecification, type ImageSource, type Map as LibreMap } from 'maplibre-gl';
import type { BeachProfile } from '../types/waves';
import depthRegions from './depthRegions.json';
import terrainFiles from './terrainFiles.json';

const indexed = new Set(terrainFiles);
const root = new URL(import.meta.env.BASE_URL+'atlas/', location.href).href;
const sourceUrl=(id:string)=>root+id+'.webp';
let flat: Promise<ArrayBuffer>|undefined;

addProtocol('relief',async({url})=>{
  const id=url.replace('relief://','').split('/').slice(-2).join('-');
  if(indexed.has(id))return {data:await (await fetch(root+'terrain/'+id+'.png')).arrayBuffer()};
  // The regional DEM has a limited extent. Outside it the globe remains
  // a satellite layer at ellipsoid height, with no invented mountains.
  flat??=fetch(root+'terrain/sea.png').then(r=>r.arrayBuffer());
  return {data:(await flat).slice(0)};
});

function raster(key:string,west:number,south:number,east:number,north:number):ImageSourceSpecification{
  return {type:'image',url:sourceUrl(key),coordinates:[
    [west,north],[east,north],[east,south],[west,south],
  ]};
}
const lat=(y:number)=>Math.atan(Math.sinh(Math.PI*(1-2*y/256)))*180/Math.PI;
const lon=(x:number)=>x*360/256-180;

function patches(b:BeachProfile){
  return [raster(b.id+'-region',b.lon-.091,b.lat-.091,b.lon+.091,b.lat+.091),
    raster(b.id,b.lon-.035,b.lat-.035,b.lon+.035,b.lat+.035)];
}

/** A local multi-scale image pyramid behind the on-demand Esri tiles.
 * Single georeferenced images stay resident throughout the whole flight, so
 * even a 14-level zoom never needs to wait for intermediate network tiles.
 */
export function addAtlas(style:StyleSpecification,beach:BeachProfile) {
  const sources=style.sources;
  sources.planet={
    type:'raster',tileSize:512,tiles:[root+'planet-{z}-{x}-{y}.webp'],
    maxzoom:2,attribution:'NASA Blue Marble',
  };
  sources.thailand=raster('andaman',lon(195),lat(126),lon(203),lat(116));
  const layers:StyleSpecification['layers']=[];
  function layer(source:string,start:number){
    layers.push({id:source+'-layer',type:'raster',source,
      paint:{'raster-fade-duration':0,
        'raster-opacity':start===0?1:['interpolate',['linear'],['zoom'],start,0,start+1,1]}});
  }
  layer('planet',0);
  layer('thailand',4.35);
  sources.bali=raster('bali',114,-9,116,-7);
  layer('bali',5.2);
  for(const x of [99,101,103])for(const y of [8,12]){
    const id='coast-'+x+'-'+y;
    sources[id]=raster(id,x-1,y-2,x+1,y+2);
    layer(id,7.3);
  }
  [sources.bay,sources.detail]=patches(beach);
  layer('bay',10.2);
  layer('detail',12.15);
  for(const [key,[w,s,e,n]] of Object.entries(depthRegions)){
    sources[key]=raster(key,w,s,e,n);
    layers.push({id:key+'-layer',type:'raster',source:key,layout:{visibility:'none'},
      paint:{'raster-fade-duration':0,'raster-opacity':['interpolate',['linear'],['zoom'],4,0,6.5,.9,11,.86,13,.44,15,.07]}});
  }
  style.layers.splice(style.layers.findIndex(l=>l.id==='esri-imagery-layer'),0,...layers);
  return style;
}
export function moveAtlas(map:LibreMap,beach:BeachProfile){
  const next=patches(beach);
  for(const [i,id] of ['bay','detail'].entries()){
    const src=map.getSource(id) as ImageSource|undefined;
    src?.updateImage({url:next[i].url!,coordinates:next[i].coordinates});
  }
}
