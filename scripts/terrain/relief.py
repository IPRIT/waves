"""Blend DeltaDTM v1.1 at low elevations into the original coast grids.
Coordinates are evaluated at pixel centres in the EGM2008 elevation tiles.
NoData and the 30 m product ceiling must not turn into pits or plateaus.

Inputs: packed grids from bake.py and phuket.py, original GeoTIFFs from
delta_dtm.py. Output SW05 (385) and SW06 (577) store corrected ground height
in eighths of a metre. Coast distance and all original surface tags are kept.
"""
from functools import lru_cache
import argparse
import gzip
import json
from pathlib import Path
import numpy as np
from scipy.ndimage import map_coordinates, gaussian_filter
import rasterio
from delta_dtm import name
from terrain_tiles import ROOT, locations
from survey import frame
from bake import axis


def smooth(a, b, x):
    q=np.clip((x-a)/(b-a),0,1)
    return q*q*(3-2*q)


@lru_cache(maxsize=3)
def read(path):
    with rasterio.open(path) as src:
        grid=src.read(1)
        assert grid.shape==(3600,3600) and abs(src.transform.a-1/3600)<1e-10
        x0,y0=src.xy(0,0)
        valid=(grid!=src.nodata)&np.isfinite(grid)&(grid<29.999)
        weight=valid.astype('f')
        grid[~valid]=0
        return x0,y0,grid,weight


def heights(folder,lon,lat,prior):
    # Interpolate through partial cells by normalising the valid weights.
    # Pixel centres coincide with integer arc seconds. Keep both sides
    # of degree boundaries continuous even on the equatorial grid.
    x=lon*3600
    y=lat*3600
    elev=np.zeros_like(prior,dtype='f')
    confidence=np.zeros_like(elev)
    for i in range(int(np.floor(lon.min()-.001)),int(np.floor(lon.max()+.001))+1):
        for j in range(int(np.floor(lat.min()-.001)),int(np.floor(lat.max()+.001))+1):
            tile=folder/name(i,j)
            if not tile.exists():continue
            x0,y0,grid,w=read(tile)
            cols=x-3600*x0
            rows=3600*y0-y
            covered=(cols>=-1)&(cols<3600)&(rows>=-1)&(rows<3600)
            if not covered.any():continue
            pt=np.array((rows[covered],cols[covered]))
            for image,target in [(grid,elev),(w,confidence)]:
                target[covered]+=map_coordinates(image,pt,order=1,mode='grid-constant',cval=0,prefilter=False)
    dtm=elev/np.maximum(confidence,1e-8)
    # A validity transition follows the raster itself, never a camera edge.
    weight=smooth(.08,.97,confidence)*(1-smooth(21.5,30,dtm))*(1-smooth(32.,51.,prior))
    return np.maximum(0,prior*(1-weight)+dtm*weight),weight


def correct(path,out,folder,loc,mesh):
    data=gzip.decompress(path.read_bytes())
    rich=data[:4]==b'SW03'
    assert data[:4] in (b'SW01',b'SW03'), 'Use fresh, uncorrected fields'
    side=577 if rich else 385
    cells=side**2
    raw=np.frombuffer(data,dtype='<i2',offset=4,count=2*cells).reshape(2,side,side).cumsum(axis=2)
    d,dem=raw[0]/16.,raw[1]/8.
    old=np.maximum(0,dem-np.minimum(5,.23*dem))
    _,absolute=frame(*loc)
    coords=absolute(mesh)
    new,w=heights(folder,coords[:,:,0],coords[:,:,1],old)
    valid=d<0
    new[~valid]=0
    # Maintain a submerged inlet separately. Classification is left intact.
    encoded=np.diff(np.rint(new*8),axis=1,prepend=0).astype('<i2').tobytes()
    target=(b'SW06' if rich else b'SW05') + data[4:4+2*cells] + encoded + data[4+4*cells:]
    assert len(target)==len(data) and np.isfinite(new).all()
    (out/path.name).write_bytes(gzip.compress(target,compresslevel=6,mtime=0))
    near=valid&(np.max(np.abs(mesh),axis=2)<550)
    selected=near&(w>.5)
    delta=abs(new-old)[selected]
    return dict(near=int(near.sum()),deltaDominant=int(selected.sum()),
        medianChangeM=round(float(np.median(delta)),2) if delta.size else None,
        maxElevationM=round(float(new.max()),2))


def run(args):
    from phuket import xz_grid
    regional=locations()
    regional.update(json.loads((ROOT/'src/engine/coordinates.json').read_text()))
    phuket=json.loads((ROOT/'src/visuals/phuketSectors.json').read_text())
    regular=np.stack(np.meshgrid(axis(),axis()),axis=-1)
    records={}
    for section,sites,mesh in [('coasts',regional,regular),('phuket',phuket,xz_grid())]:
        out=args.dest/section
        out.mkdir(parents=True,exist_ok=True)
        for i,(key,loc) in enumerate(sites.items()):
            path=args.source/section/(key+'.bin')
            if not path.exists():raise FileNotFoundError(path)
            item=correct(path,out,args.tiles,loc,mesh)
            records[section+'/'+key]=item
            if i%50==0 or key in ('bang-tao','nai-harn','ya-nui','kata-noi'):print(section,i,key,item,flush=True)
    (args.dest/'terrain.json').write_text(json.dumps(records,indent=2)+'\n')


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('tiles',type=Path)
    parser.add_argument('dest',type=Path)
    parser.add_argument('--source',type=Path,default=ROOT/'public')
    run(parser.parse_args())
