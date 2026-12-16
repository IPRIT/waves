"""Cache numeric DEMs locally. Source: Mapzen Terrain Tiles, terrarium z12."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import re, subprocess, math
import numpy as np
import json,sys
import png
from functools import lru_cache

ROOT=Path(__file__).resolve().parents[2]
ZOOM = 12

def locations():
    if '--extra' in sys.argv:
        return json.loads((ROOT/'src/engine/coordinates.json').read_text())
    source=(ROOT/'src/engine/beaches.ts').read_text()
    return {i: (float(lon),float(lat),float(direction)) for i,lat,lon,direction in
            re.findall(r"id: '([^']+)',[^}]*?lat: ([\d.]+),\s*lon: ([\d.]+),\s*facingDeg: ([\d.]+)",source)}

def coord(lon,lat):
    return (lon+180) / 360 * (2**ZOOM), (1-np.arcsinh(np.tan(np.radians(lat)))/math.pi) * (2**(ZOOM-1))

def get_tile(key):
    x,y=key
    dest=Path(f'dem/{x}-{y}.png')
    if not dest.is_file():
        url=f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{ZOOM}/{x}/{y}.png'
        subprocess.run(['curl','-fsSL','--retry','2','--max-time','35',url,'-o',str(dest)],check=True)
    return dest

@lru_cache(maxsize=30)
def read_dem(x,y):
    width,height,pixels,info = png.Reader(filename=str(get_tile((x,y)))).read_flat()
    raw=np.array(pixels,dtype=np.float32).reshape(height,width,info['planes'])
    return raw[:,:,0]*256+raw[:,:,1]+raw[:,:,2]/256-32768

def elevations(lon,lat):
    from scipy.ndimage import map_coordinates
    x,y=coord(lon,lat)
    xmin,xmax=math.floor(x.min()-.01),math.floor(x.max()+.01)
    ymin,ymax=math.floor(y.min()-.01),math.floor(y.max()+.01)
    mosaic=np.block([[read_dem(i,j) for i in range(xmin,xmax+1)] for j in range(ymin,ymax+1)])
    return map_coordinates(mosaic,[(y-ymin)*256-.5,(x-xmin)*256-.5],order=1,mode='nearest')

if __name__=='__main__':
    Path('dem').mkdir(exist_ok=True)
    keys=set()
    for lon,lat,_ in locations().values():
        x,y=coord(lon,lat)
        for tx in range(math.floor(x-1.6),math.floor(x+1.6)+1):
            for ty in range(math.floor(y-1.6),math.floor(y+1.6)+1):
                keys.add((tx,ty))
    print(len(locations()),'beaches,',len(keys),'tiles')
    with ThreadPoolExecutor(5) as pool:
        list(pool.map(get_tile,sorted(keys)))
