"""Generate streaming, overlapping metric coastal frames for Phuket island.
Inputs in the working directory: Geofabrik Thailand extract (tailand.osm.pbf),
shores.json, more.json from extract.py and Mapzen Terrarium tile cache dem/.
"""
import json,gzip,math,sys
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from threading import local as thread_local
from collections import defaultdict
import shapely as shp
from shapely.ops import linemerge
import numpy as np
from scipy.spatial import cKDTree
import osmium as osm
from survey import Atlas,frame,normal_at
from terrain_tiles import ROOT, coord, get_tile, elevations, locations
from bake import land_mask, parts
from sites import numeric

OUT=Path(sys.argv[sys.argv.index('--out')+1]) if '--out' in sys.argv else ROOT/'public/phuket'
OUT.mkdir(exist_ok=True)
ORIGIN=(98.338,7.99)
world,geo=frame(*ORIGIN)
COVERAGE=380
MANIFEST=ROOT/'src/visuals/phuketSectors.json'
def main_island(atlas):
    lines=linemerge([shp.LineString(world(line.coords)) for k,_,_,line in atlas.near(*ORIGIN,.38) if k=='coastline'])
    return max((line for line in lines.geoms if line.is_closed and shp.Polygon(line).contains(shp.Point(0,0))),key=lambda v:v.length)

def anchors(atlas):
    line=main_island(atlas)
    profiles={**locations(),'ya-nui':json.loads((ROOT/'src/engine/coordinates.json').read_text())['ya-nui']}
    official={k:list(v) for k,v in profiles.items() if 98.23<v[0]<98.47 and 7.7<v[1]<8.26}
    points=world([p[:2]for p in official.values()])
    # Greedy covering of the complete ring. Points are on the coastline, with
    # a regularised outward tangent to avoid flips on tiny rock outcrops.
    chainage=np.arange(0,line.length,35.)
    coast=shp.get_coordinates(shp.line_interpolate_point(line,chainage))
    ds=cKDTree(points).query(coast)[0]
    extra={}
    while ds.max()>COVERAGE:
        i=np.argmax(ds)
        loc=coast[i]
        az=normal_at(line,chainage[i],66)%360
        lon,lat=geo(loc)
        extra['pk%03d'%len(extra)]=[round(lon,7),round(lat,7),round(az,1)]
        ds=np.minimum(ds,np.linalg.norm(coast-loc,axis=1))
    print('Main island length',round(line.length),'m. Named',len(official),'extra',len(extra),'max distance',round(ds.max()),'m',flush=True)
    records={**official,**extra}
    Path('sectors.json').write_text(json.dumps(records))
    return records

def ensure_dem():
    tiles=set()
    for lon,lat in [(98.104,7.64),(98.586,8.35)]:
        tx,ty=coord(lon,lat)
        tiles.add((int(tx),int(ty)))
    xs,ys=zip(*tiles)
    keys=[(i,j)for i in range(min(xs),max(xs)+1)for j in range(min(ys),max(ys)+1)]
    with ThreadPoolExecutor(5) as pool:
        list(pool.map(get_tile,keys))

def xz_grid():
    # 2 m through the full sector handoff radius, then about 20 m at 1 km.
    # Keep in sync with field.ts. This is sample spacing, not DEM accuracy.
    i=np.arange(-288,289)
    a=np.abs(i)
    b=np.maximum(0,a-190)
    c=np.maximum(0,a-260)
    v=np.sign(i)*(2*a + .16*b*b+8.46*c*c)
    return np.stack(np.meshgrid(v,v),axis=-1)

def geology(atlas):
    extent=shp.box(-27700,-40700,28500,42200)
    lines=[]; polys=defaultdict(list)
    for k,i,name,line in atlas.near(*ORIGIN,.59):
        if k not in ['coastline','sand','beach','water','reef']:continue
        geom=shp.LineString(world(line.coords))
        if not geom.intersects(extent):continue
        if k=='coastline':lines.extend(parts(geom.intersection(extent)))
        elif geom.is_closed and len(geom.coords)>3:
            poly=shp.Polygon(geom).buffer(0)
            if poly.area>100:
                if k in ['beach','sand']:polys[1].append(poly.buffer(2))
                elif k=='water':polys[2].append(poly)
                elif k=='reef':polys[3].append(poly)
    # Construct the signed-distance query index just once for all frames.
    network=shp.unary_union(lines+[extent.boundary])
    tree=shp.STRtree(lines)
    regions=[]
    for region in shp.get_parts(shp.polygonize(shp.get_parts(network))):
        if region.area<.1:continue
        p=region.representative_point();line=lines[tree.nearest(p)]
        s=line.project(p)
        a=line.interpolate(max(0,s-.2));b=line.interpolate(min(line.length,s+.2))
        if (b.y-a.y)*(p.x-a.x)>(b.x-a.x)*(p.y-a.y):regions.append(region)
    land=shp.unary_union(regions)
    assert land.contains(shp.Point(0,0))
    shp.prepare(land)
    index=cKDTree(shp.get_coordinates(shp.segmentize(shp.MultiLineString(lines),.86)))
    layers={}
    for k,arr in polys.items():
        v=shp.unary_union(arr)
        shp.prepare(v);layers[k]=v
    return land,index,layers

def coast_frame(key,item,points,land,index,layers):
    lon,lat,bearing=item
    _,absolute=frame(lon,lat,bearing)
    lnglat=absolute(points)
    local=world(lnglat)
    x,y=local[:,:,0],local[:,:,1]
    terrain=shp.contains_xy(land,x,y)
    # A finite search radius avoids traversing every coastal vertex inland.
    d=index.query(local,distance_upper_bound=840,workers=1)[0]
    dist=np.minimum(d,841)
    dist[terrain]*=-1
    flags=np.zeros_like(x,dtype='uint8')
    for k,polys in layers.items():
        mask=shp.contains_xy(polys,x,y)
        if k==1:flags[mask]=k
        elif k==2:flags[mask&terrain&(dist<-4)]=k
        else:flags[mask&~terrain]=k
    dem=elevations(lnglat[:,:,0],lnglat[:,:,1])
    dem[~terrain]=0
    packed=bytearray(b'SW03')
    for arr in (np.round(dist*16),np.round(np.clip(dem,0,1800)*8)):
        packed+=np.diff(arr,axis=1,prepend=0).astype('<i2').tobytes()
    packed+=flags.tobytes()
    (OUT/(key+'.bin')).write_bytes(gzip.compress(bytes(packed),compresslevel=5,mtime=0))
    return abs(dist[288,288])

class PhuketWays(osm.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.records=[]
    def node(self,n):
        if n.tags.get('generator:source')=='wind' and 98.22<n.location.lon<98.48 and 7.7<n.location.lat<8.27:
            self.records.append((2,[],shp.Point(n.location.lon,n.location.lat)))
    def way(self,w):
        if len(w.nodes)<2 or not w.nodes[0].location.valid():return
        t=w.tags;house=t.get('building');road=t.get('highway')
        extra= t.get('amenity')=='parking' or t.get('leisure') in ('pitch','swimming_pool')
        if not house and not road and not extra:return
        x,y=w.nodes[0].lon,w.nodes[0].lat
        if not(98.21<x<98.5 and 7.70<y<8.28):return
        points=[(n.lon,n.lat)for n in w.nodes if n.location.valid()]
        if len(points)<2:return
        if (house or extra) and w.is_closed() and len(points)>3:
            poly=shp.Polygon(points)
            if not poly.is_valid:return
            size=poly.area*12271200000
            if extra:
                if size>55:
                    kind=0 if t.get('amenity')=='parking' else (1 if t.get('leisure')=='pitch' else 2)
                    self.records.append((3,[kind],poly.simplify(.000008)))
            elif house not in ('no','roof','ruins','construction','shed') and size>34:
                height=numeric(t.get('height')) or ((numeric(t.get('building:levels'))or 0)*3.1) or (4.4 if size<200 else 7)
                if not 2.5<height<100:return
                kind=1 if t.get('name')=='The Nai Harn' else 2 if house in ['temple','shrine'] else 0
                # Footprints in the mapped Wat Nai Harn precinct (way
                # 242421255). Tag the two halls separately from resort rooms.
                if w.id==146433887:kind=3
                if w.id==1049333656:kind=4
                self.records.append((0,[round(height*10),kind],poly.simplify(.000005)))
        elif road and road not in ('proposed','construction','abandoned','platform','corridor') and t.get('tunnel')!='yes':
            width=2 if road in ('footway','path','pedestrian','track','steps','cycleway','bridleway') else 4 if road in ('service','living_street') else 6 if road in ('residential','unclassified') else 8
            item=shp.LineString(points).simplify(.000004)
            self.records.append((1,[width],item))

def ways(sectors):
    source=PhuketWays()
    source.apply_file('tailand.osm.pbf',locations=True,idx='flex_mem',filters=[osm.filter.KeyFilter('highway','building','amenity','leisure','generator:source')])
    rec=source.records
    tree=shp.STRtree([p for k,t,p in rec])
    print('OSM features',len(rec),flush=True)
    for name,(lon,lat,bearing) in sectors.items():
        local,_=frame(lon,lat,bearing)
        point=shp.Point(lon,lat)
        result=[[],[],[],[]]
        for j in sorted(tree.query(point.buffer(.013))):
            k,props,p=rec[j]
            level=.0095 if k==0 else .0123
            if point.distance(p)>level:continue
            if k==1:p=p.intersection(point.buffer(.013))
            for part in shp.get_parts(p):
                if part.is_empty:continue
                if k in (0,3) and part.geom_type!='Polygon':continue
                coords=part.exterior.coords[:-1] if k in (0,3) else part.coords
                if len(coords)<(1 if k==2 else 2):continue
                row=np.rint(local(coords)*10).astype(int).reshape(-1).tolist()
                result[k].append(props+row)
        out=OUT/(name+'.sites')
        out.write_bytes(gzip.compress(json.dumps(result,separators=(',',':')).encode(),compresslevel=6,mtime=0))
        if name in ['nai-harn','bang-tao','kata-noi']:print(name,[len(t) for t in result],flush=True)

if __name__=='__main__':
    if 'init' in sys.argv:
        anchors(Atlas());ensure_dem()
    sectors=json.loads(Path('sectors.json').read_text())
    if 'coasts' in sys.argv:
        land,index,layers=geology(Atlas())
        # Prepared GEOS geometries have mutable lazy point-in-polygon
        # indexes. Never issue concurrent contains_xy on the same object.
        shore_wkb=shp.to_wkb(land)
        layer_wkb={k:shp.to_wkb(v) for k,v in layers.items()}
        worker=thread_local()
        def prepare_worker():
            worker.shore=shp.from_wkb(shore_wkb)
            shp.prepare(worker.shore)
            worker.layers={k:shp.from_wkb(v) for k,v in layer_wkb.items()}
            for v in worker.layers.values():shp.prepare(v)
        points=xz_grid()
        def bake(entry):
            k,v=entry
            if (OUT/(k+'.bin')).exists() and 'resume' in sys.argv:return 0
            return coast_frame(k,v,points,worker.shore,index,worker.layers)
        with ThreadPoolExecutor(3,initializer=prepare_worker) as pool:
            result=[]
            for n,d in enumerate(pool.map(bake,sectors.items())):
                result.append(d)
                if n%10==0:print(n,round(d,2),flush=True)
        print('max distance from shore',max(result))
    if 'ways' in sys.argv:ways(sectors)
    if 'manifest' in sys.argv:
        for name in sectors:
            assert (OUT/(name+'.bin')).is_file() and (OUT/(name+'.sites')).is_file(),name
        MANIFEST.write_text(json.dumps(sectors,separators=(',',':'))+'\n')
