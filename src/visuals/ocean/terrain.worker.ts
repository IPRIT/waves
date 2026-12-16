import { Coast } from './field';
import { packGround } from './ground';
import {gradeRoads} from './roadProfile';
import type { BeachProfile } from '../../types/waves';

self.onmessage=(event:MessageEvent<{id:number;beach:BeachProfile;bytes:ArrayBuffer;roads:number[][]}>)=>{
  const {id,beach,bytes,roads}=event.data;
  try{
    const coast=new Coast(beach,bytes);
    gradeRoads(coast,roads);
    const ground=packGround(coast);
    self.postMessage({id,ground},{transfer:Object.values(ground).filter(ArrayBuffer.isView).map(a=>a.buffer)});
  }catch{
    self.postMessage({id});
  }
};
