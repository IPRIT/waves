"""Read selected 2021 WorldCover Sentinel-2 RGBNIR bands from cloud-optimized
GeoTIFFs. Raster values are processed as reflectance, in their native 0–10,000
units. A separate encoder builds the Web Mercator map textures.
"""
import json, os, sys, re, math, subprocess
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
from terrain_tiles import locations
os.environ['GDAL_DISABLE_READDIR_ON_OPEN']='EMPTY_DIR'
os.environ['CPL_VSIL_CURL_ALLOWED_EXTENSIONS']='.tif'
os.environ['GDAL_HTTP_MAX_RETRY']='3'
os.environ['GDAL_HTTP_RETRY_DELAY']='1'
os.environ['GDAL_HTTP_TIMEOUT']='75'
import rasterio
from rasterio.windows import Window

def key(lon,lat):
    return f'''{('S' if lat<0 else 'N')}{abs(lat):02d}E{lon:03d}'''

def download_gibs(index):
    i,j=index
    path=Path(f'gibs/{i}-{j}.jpeg')
    if not path.is_file():
        url=f'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/8/{j}/{i}.jpeg'
        subprocess.run(['curl','-fsSL','--retry','2','--max-time','60',url,'-o',str(path)],check=True)

def bands(index):
    x,y=index
    id=key(x,y)
    base='https://esa-worldcover-s2.s3.eu-central-1.amazonaws.com/rgbnir/2021'
    url=f'{base}/{id[:3]}/ESA_WorldCover_10m_2021_v200_{id}_S2RGBNIR.tif'
    count=0
    try:
        with rasterio.open('/vsicurl/'+url) as ds:
            for stride,i,j in sorted(set(requests[index]),reverse=True):
                n=12000//stride
                sampleSize=750 if stride==16 else 1000
                path=Path(f's2/{id}-{stride}-{i}-{j}.raw')
                if path.exists() and path.stat().st_size==sampleSize*sampleSize*8:continue
                region=Window(i*sampleSize*stride,j*sampleSize*stride,sampleSize*stride,sampleSize*stride)
                assert ds.count==4 and ds.width==ds.height==12000 and region.col_off+region.width<=12000
                arr=ds.read(window=region,out_shape=(4,sampleSize,sampleSize))
                arr.astype('<u2').tofile(path)
                count+=1
    except Exception as e:
        print('unavailable',id,str(e)[:250],flush=True)
        return
    print(id,count,'new grids',flush=True)

if __name__=='__main__':
    Path('s2').mkdir(exist_ok=True)
    Path('gibs').mkdir(exist_ok=True)
    requests=defaultdict(list)
    for x in (range(114,116) if '--extra' in sys.argv else range(98,103)):
        for y in (range(-9,-7) if '--extra' in sys.argv else range(6,14)):
            requests[x,y].append((16,0,0))
    beaches=locations()
    for name,(lon,lat,_) in beaches.items():
        for stride,reach in [(1,.039),(4,.096)]:
            for a in range(math.floor((lon-reach)*12/stride),math.floor((lon+reach)*12/stride)+1):
                for b in range(math.floor((lat-reach)*12/stride),math.floor((lat+reach)*12/stride)+1):
                    n=12//stride
                    requests[a//n,b//n].append((stride,a%n,n-1-b%n))
    manifest={'locations':beaches,'tiles':{key(*k):list(set(v)) for k,v in requests.items()}}
    Path('spectral.json').write_text(json.dumps(manifest))
    print(sum(len(v) for v in manifest['tiles'].values()),'selected windows')
    with ThreadPoolExecutor(5) as pool:
        if 'gibs' in sys.argv:
            list(pool.map(download_gibs,[(i,j) for i in range(195,203) for j in range(116,126)]))
        else:
            list(pool.map(bands,sorted(requests.keys(),key=lambda pt:abs(pt[0]-98)+abs(pt[1]-7))))
