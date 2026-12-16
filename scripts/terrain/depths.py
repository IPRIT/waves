"""Build the two optional shaded ocean relief overlays from NOAA ETOPO 2022.

Run with a cache directory as the first argument. Input 15 arc-second surface
grids from NCEI in that directory are named N15E090.tif and N00E105.tif.
Use the geographic corners in atlas.ts with this Web Mercator resampling.
"""
import json
from pathlib import Path
import sys
import numpy as np
import rasterio
from rasterio.warp import reproject, transform_bounds, Resampling
from rasterio.transform import from_bounds
from scipy.ndimage import gaussian_filter

CACHE = Path(sys.argv[1])
OUT = Path(__file__).resolve().parents[2] / 'public' / 'atlas'
META = OUT.parents[1] / 'src' / 'visuals' / 'depthRegions.json'
LEVELS = [0, 10, 25, 50, 100, 200, 500, 1000, 2500, 6000]
PIGMENTS = np.array([
    [124, 229, 208], [65, 182, 183], [32, 142, 167], [27, 105, 154],
    [20, 84, 139], [18, 60, 113], [16, 49, 98], [14, 38, 78],
    [9, 29, 66], [5, 17, 44]
])
bounds = {'andaman-depth': [95, 4, 104.75, 14.5], 'bali-depth': [113, -10.25, 117, -6.5]}

def shade(name, source):
    west,south,east,north = bounds[name]
    width,height = round((east-west)*240),round((north-south)*240)
    depth = np.zeros((height,width), dtype='float32')
    projection = 'EPSG:3857'
    box = transform_bounds('EPSG:4326',projection,west,south,east,north)
    with rasterio.open(CACHE / (source + '.tif')) as ds:
        reproject(rasterio.band(ds,1), depth, dst_crs=projection,
                  dst_transform=from_bounds(*box,width,height), resampling=Resampling.bilinear)
    depth = -depth
    assert np.isfinite(depth).all() and -3000 < np.quantile(depth,.02)<0 and np.quantile(depth,.98)>40
    y,x=np.ogrid[0:height,0:width]
    # Fade near both the shoreline (uncertain sub-grid depth) and regional limits.
    alpha = np.clip(depth/3,0,1)*np.minimum(1,np.minimum(np.minimum(x,width-1-x),np.minimum(y,height-1-y))/138)
    depth = np.maximum(0,depth)
    gy,gx = np.gradient(gaussian_filter(depth,.7))
    emboss = 1+.17*np.tanh((gx+.47*gy)/10)
    grade = np.maximum(.25,np.hypot(gx,gy))
    for value in [10,20,30,50,100,200,500,1000,2000,3000,4000]:
        gap = np.abs(depth-value)/np.minimum(value*.11,grade)
        emboss += np.exp(-gap**2*5.2)*.24
    rgba = np.zeros((4,height,width),dtype='uint8')
    for i,channel in enumerate(PIGMENTS.T):
        rgba[i]=np.clip(np.interp(depth,LEVELS,channel)*emboss,0,255)
    rgba[3]=(alpha*242).astype('uint8')
    with rasterio.open(OUT / (name+'.webp'),'w',driver='WEBP',dtype='uint8',count=4,
                       width=width,height=height,quality=91) as img:
        img.write(rgba)
    print(name,width,height,round(depth.max()),'m')
if __name__ == '__main__':
    shade('andaman-depth','N15E090')
    shade('bali-depth','N00E105')
    META.write_text(json.dumps(bounds,indent=2)+'\n')
