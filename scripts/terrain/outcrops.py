"""Place persistent rock cluster anchors along the unsanded OSM coast.
One global sequence per shore. Adjacent LOD frames carry the same anchor ID,
azimuth, spacing and relative relief. Individual stones are reconstructed.
Run in the same data directory as phuket.py, after baking ways.
"""
from pathlib import Path
import gzip
import json
import argparse
import numpy as np
from scipy.spatial import cKDTree
import shapely as shp
from survey import Atlas,frame
from terrain_tiles import ROOT,elevations
from phuket import ORIGIN,world,geo


def sample(atlas):
    # In the right-handed map frame (+x east, +z south), the left side
    # of each directed OSM coastline is land, hence normal (dz, -dx).
    lines=[]
    sand=[]
    for kind,ref,_,source in atlas.near(*ORIGIN,.39):
        if kind=='coastline':
            path=shp.LineString(world(source.coords))
            lines.append((ref,path))
        if kind in ('sand','beach') and source.is_closed and len(source.coords)>3:
            sand.append(shp.Polygon(world(source.coords)).buffer(4.5))
    sand=shp.unary_union(sand)
    shp.prepare(sand)
    samples=[]
    for ref,curve in sorted(lines,key=lambda item:item[0]):
        if curve.length<1:continue
        axis=np.arange(1.,curve.length,4.35)
        def points(s):
            return shp.get_coordinates(shp.line_interpolate_point(curve,s.clip(0,curve.length)))
        track=points(axis)
        tangent=points(axis+4.8)-points(axis-4.8)
        side=tangent[:,::-1]*[1,-1]
        normal=side/np.maximum(np.linalg.norm(side,axis=1)[:,None],.01)
        mask=np.any([shp.contains_xy(sand,*(track+k*normal).T) for k in (-3,0,5,11)],axis=0)
        if not mask.all():
            samples.append(np.hstack([track,normal])[~mask])
    points=np.vstack(samples)
    # Restrict the input elevations to the same cache as the coastal frames.
    coords=geo(points[:,0:2]+points[:,2:]*26)
    mask=(coords[:,0]>98.22)&(coords[:,0]<98.47)&(coords[:,1]>7.72)&(coords[:,1]<8.26)
    points=points[mask]
    coords=coords[mask]
    altitude=elevations(coords[:,0],coords[:,1])
    slope=np.clip((altitude-3)/22,0,1)
    # Keep low-energy eastern mudflats clear. The exposed west is rockier.
    strength=np.maximum(slope,np.where(coords[:,0]<98.33,.36,0))
    keep=strength>.08
    return points[keep],np.rint(strength[keep]*100).astype(int)


def write(dest):
    entries=json.loads((ROOT/'src/visuals/phuketSectors.json').read_text())
    points,exposure=sample(Atlas())
    tree=cKDTree(points[:,:2])
    dest.mkdir(exist_ok=True,parents=True)
    total=0
    for name,(lon,lat,heading) in entries.items():
        local,_=frame(lon,lat,heading)
        idx=np.asarray(sorted(tree.query_ball_point(world([lon,lat]),1520)),dtype=int)
        xy=np.rint(local(geo(points[idx,:2]))*10)
        normal=points[idx,2:]
        theta=np.arctan2(normal[:,0],normal[:,1])+np.deg2rad(heading)
        data=np.column_stack([xy,np.rint(theta*1000),exposure[idx],idx]).astype(int).tolist()
        original=ROOT/'public/phuket'/(name+'.sites')
        sites=json.loads(gzip.decompress(original.read_bytes()))[:4]
        sites.append(data)
        packed=json.dumps(sites,separators=(',',':')).encode()
        (dest/original.name).write_bytes(gzip.compress(packed,compresslevel=7,mtime=0))
        total+=len(data)
        if name in ('nai-harn','ya-nui','pk252','bang-tao','pk225'):print(name,len(data))
    print(len(entries),'sectors,',len(points),'global samples,',total,'instances')


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--out',type=Path,default=ROOT/'public/phuket')
    write(parser.parse_args().out)
