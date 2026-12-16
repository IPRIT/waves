import { Coast,type PackedGround } from './field';
import { terrainDirectory } from './sectors';
import { getSites } from './textures';
import { gradeRoads } from './roadProfile';
import type { BeachProfile } from '../../types/waves';
export * from './field';

let geometryWorker:Worker|undefined;
let ticket=0,unavailable=false;
const requests=new Map<number,(ground?:PackedGround)=>void>();

/** One module worker shared by preview, map and flight. Transfer mesh buffers
 * directly and retain the compact input for a main-thread fallback. */
async function prepareGround(beach:BeachProfile,bytes:ArrayBuffer,roads:number[][]){
  const local=()=>{
    const coast=new Coast(beach,bytes);
    gradeRoads(coast,roads);
    return coast;
  };
  if(unavailable||typeof Worker==='undefined'||!import.meta.url?.startsWith('http'))return local();
  if(!geometryWorker){
    try{
      geometryWorker=new Worker(new URL('./terrain.worker.ts',import.meta.url),{type:'module'});
      geometryWorker.onmessage=({data})=>{
        requests.get(data.id)?.(data.ground);
        requests.delete(data.id);
      };
      geometryWorker.onerror=()=>{
        unavailable=true;
        geometryWorker?.terminate();geometryWorker=undefined;
        for(const done of requests.values())done();
        requests.clear();
      };
    }catch{unavailable=true;return local();}
  }
  const input=bytes.slice(0);
  const ground=await new Promise<PackedGround|undefined>(resolve=>{
    const id=++ticket;
    requests.set(id,resolve);
    geometryWorker!.postMessage({id,beach,bytes:input,roads},[input]);
  });
  return ground?new Coast(beach,bytes,ground):local();
}

const cache = new Map<string, Promise<Coast>>();

export function loadCoast(beach: BeachProfile) {
  let job = cache.get(beach.id);
  if (!job) {
    const directory=terrainDirectory(beach.id);
    const version='?v=dtm1';
    job = fetch(`${import.meta.env.BASE_URL}${directory}/${beach.id}.bin${version}`)
      .then(async r => {
        if (!r.ok || !r.body) throw new Error('Coast not available');
        const binary = await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
        const sites=await getSites(beach.id);
        return prepareGround(beach,binary,sites[1]);
      }).catch(e => {
        if (cache.get(beach.id) === job) cache.delete(beach.id);
        throw e;
      });
  }
  cache.delete(beach.id);
  cache.set(beach.id, job);
  if (cache.size > 3) cache.delete(cache.keys().next().value!);
  return job;
}
