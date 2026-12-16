"""Generate compact, non-uniform SDF and elevation fields for the app.
Run from the same directory as extract.py outputs and the dem/ tile cache.
The coast is the zero contour, +x is right looking out to sea, +z is inland.
"""
import gzip, sys
import numpy as np
from scipy.spatial import cKDTree
import shapely as shp
from shapely.ops import polygonize
from terrain_tiles import ROOT, locations, elevations
from survey import Atlas, frame

def axis():
    i=np.arange(-192,193)
    a=np.abs(i)
    b=np.maximum(0,a-100)
    c=np.maximum(0,a-160)
    return np.sign(i)*(2*a + .15*b*b + 6.45*c*c)

def parts(geom):
    if geom.is_empty: return
    if hasattr(geom,'geoms'):
        for sub in geom.geoms:yield from parts(sub)
    elif geom.geom_type=='LineString':
        yield geom

def land_mask(coasts, x, z, box):
    # Clip directed OSM ways and polygonize with a closed outer boundary.
    # Land is to the left of each directed way in geographic space.
    network=shp.unary_union(coasts+[box.boundary])
    mask=np.zeros(x.shape,bool)
    tree=shp.STRtree(coasts)
    for region in polygonize(network):
        if region.area < .1: continue
        p=region.representative_point()
        line=coasts[tree.nearest(p)]
        s=line.project(p)
        a=line.interpolate(max(0,s-.2))
        b=line.interpolate(min(line.length,s+.2))
        if (b.y-a.y)*(p.x-a.x) > (b.x-a.x)*(p.y-a.y):
            shp.prepare(region)
            mask |= shp.contains_xy(region,x,z)
    return mask

def surface(label,lon,lat,heading,atlas):
    local,absolute=frame(lon,lat,heading)
    coords=axis()
    x,z=np.meshgrid(coords,coords)
    limits=shp.box(-8500,-8500,8500,8500)
    coasts=[]
    layers={'beach':[], 'water':[], 'reef':[]}
    for kind,idx,name,line in atlas.near(lon,lat,.13):
        geom=shp.LineString(local(line.coords))
        if kind=='coastline':
            coasts.extend(parts(geom.intersection(limits)))
            continue
        if kind=='sand': kind='beach'
        if kind in layers and geom.is_closed and len(geom.coords)>3:
            poly=shp.Polygon(geom).buffer(0)
            if poly.area>180 and poly.intersects(limits):
                layers[kind].append(poly)
    land=land_mask(coasts,x,z,limits)
    # Submetre coastal sampling prevents a coarse elevation map from moving
    # a beach, small island, estuary or the waterline around an outcrop.
    samples=shp.get_coordinates(shp.segmentize(shp.MultiLineString(coasts),.65))
    dist=cKDTree(samples).query(np.stack([x,z],axis=2),workers=2,distance_upper_bound=1200)[0]
    dist=np.minimum(dist,1201.)
    dist[land]*=-1
    assert land[194,192] and not land[190,192], f'origin is off shore at {label} {dist[192,192]}'
    flags=np.zeros_like(x,dtype='uint8')
    for kind,layerset in layers.items():
        if not layerset:continue
        region=shp.unary_union(layerset)
        shp.prepare(region)
        if kind=='beach':
            # Capture the actual extent of the sand behind the mean shoreline.
            flags[shp.contains_xy(region.buffer(3),x,z)]=1
        elif kind=='water':
            flags[shp.contains_xy(region,x,z)&land&(dist<-5)]=2
        else:
            flags[shp.contains_xy(region,x,z)&~land]=3
    coords_geo=absolute(np.stack((x,z),axis=-1))
    dem=elevations(coords_geo[:,:,0],coords_geo[:,:,1])
    dem[~land]=0
    # Separate little-endian delta-coded planes for deterministic compression.
    packed=bytearray(b'SW01')
    for arr in (np.round(np.clip(dist,-2047,2047)*16),np.round(np.clip(dem,0,1800)*8)):
        packed+=np.diff(arr,axis=1,prepend=0).astype('<i2').tobytes()
    packed+=flags.tobytes()
    outdir=ROOT/'public/coasts'
    outdir.mkdir(parents=True,exist_ok=True)
    data=gzip.compress(bytes(packed),compresslevel=7,mtime=0)
    (outdir/(label+'.bin')).write_bytes(data)
    print(f'{label:29s} coast {dist[192,192]:5.1f} m · beach {np.sum(flags[192:242,192]==1)*2:3} m · max {np.max(dem):4.0f} m · {len(data)/1024:.0f} KiB')

if __name__=='__main__':
    atlas=Atlas()
    for label,info in locations().items():
        if not sys.argv[1:] or label in sys.argv[1:] or '--extra' in sys.argv and (info[1]<0)==('bali' in sys.argv):
            surface(label,*info,atlas)
