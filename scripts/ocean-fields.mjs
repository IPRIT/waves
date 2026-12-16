/**
 * Generate periodic, linear data textures offline. Requires libjpeg cjpeg.
 * R/G are wave slopes, B short capillary heights. Foam stores coverage,
 * curled filaments, and a high-frequency breakup mask. No cell diagram.
 */
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const size = 1024, N = size * size;
let state = 0x315de;
function rand() {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return state / 4294967296;
}

const field = Float32Array.from({ length: N }, () => rand() * 2 - 1);
const smooth = t => t * t * (3 - 2 * t);
const at = (x, y) => (y & 1023) * size + (x & 1023);
function noise(x, y, freq, seed = 0) {
  x *= freq;
  y *= freq;
  const u = Math.floor(x), v = Math.floor(y);
  const a = smooth(x-u), b = smooth(y-v);
  const get = (i,j) => field[at((i & (freq-1))+seed,(j & (freq-1))+seed*7)];
  return (1-b) * (get(u,v)*(1-a) + get(u+1,v)*a)
    + b * (get(u,v+1)*(1-a) + get(u+1,v+1)*a);
}

function save(name, bytes) {
  const result = spawnSync(process.env.CJPEG || 'cjpeg', ['-quality','90','-sample','1x1','-optimize'],{
    input: Buffer.concat([Buffer.from(`P6\n${size} ${size}\n255\n`),Buffer.from(bytes)]),
    maxBuffer: 8 << 20,
  });
  if (result.status !== 0) throw result.error || new Error(result.stderr.toString());
  writeFileSync(new URL('../public/surface/'+name+'.jpg',import.meta.url),result.stdout);
}

const cap = new Uint8ClampedArray(N*3), foam = new Uint8ClampedArray(N*3);
const potential = new Float32Array(N);
for (let y = 0; y < size; y++) {
  for (let x = 0; x < size; x++) {
    const s = x / size, t = y / size, i = y * size + x;
    let u=s, v=t;
    // Alternating incompressible shear. Eddy scale halves after each pass.
    for(let n=4;n<=128;n*=2) {
      u += .33*noise(s,v,n,106)/n;
      v -= .32*noise(u,t,n,407)/n;
    }
    const a=noise(u,v,8,2), b=noise(u,v,16,5), c=noise(u,v,32,8);
    const mid=noise(u,v,64,200), fine=noise(u,v,128,510), micro=noise(s,t,256,57);
    const f=.34*a + .28*b + .18*c + .12*mid + .08*fine;
    const lace=Math.exp(-Math.abs(f+.09+c*.1+fine*.03)*14);
    foam[3*i] = 128+f*240+micro*13;
    foam[3*i+1] = 220*lace+44*mid+21*micro;
    foam[3*i+2] = 128+74*mid+58*fine+62*micro+rand()*55-27;
    const n0=noise(s,t,8,8), n1=noise(s,t,16,96);
    const cross=noise(s,t,32,55), detail=noise(s,t,64,417);
    const ss=s+.005*n0+.004*n1, tt=t+.009*n1+.005*cross;
    let h=0;
    for(let k=8;k<=128;k*=2){
      const warp=noise(ss,tt,k,k+11)*.013;
      const train=noise(ss,tt*2+warp,k,343+k);
      h+=Math.pow(10/k,.95)*(train+.17*train*train);
    }
    potential[i]=h + .09*detail+.05*micro;
  }
}
for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const i=at(x,y);
  cap[3*i]=128+750*(potential[at(x-1,y)]-potential[at(x+1,y)]);
  cap[3*i+1]=128+570*(potential[at(x,y-1)]-potential[at(x,y+1)]);
  cap[3*i+2]=128+66*potential[i];
}
save('ripples',cap);
save('spindrift',foam);
