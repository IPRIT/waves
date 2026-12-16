"""Small, anonymised building footprints and roads around each beach.
Coordinates are local decimetres. Roof heights, where unknown, are estimates.
"""
import gzip, json, re, sys, math
from pathlib import Path
from collections import defaultdict
import shapely as shp
import osmium as osm
from survey import frame
from terrain_tiles import ROOT, locations

def numeric(s):
    if not s: return None
    n=re.search(r'[0-9]+\.?[0-9]*',s)
    return float(n.group(0)) if n else None

class Settlements(osm.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.bins=defaultdict(list)
        self.data={}
        for label,(lon,lat,heading) in locations().items():
            if '--extra' in sys.argv and (lat<0)!=('bali' in sys.argv[1]):continue
            self.data[label]=[[],[],[]]
            local,_=frame(lon,lat,heading)
            for x in range(int(lon*50)-1,int(lon*50)+2):
                for y in range(int(lat*50)-1,int(lat*50)+2):
                    self.bins[x,y].append((label,lon,lat,local))

    def node(self,n):
        if n.tags.get('generator:source')!='wind':return
        for label,lon,lat,local in self.bins.get((int(n.location.lon*50),int(n.location.lat*50)),[]):
            x,z=local((n.location.lon,n.location.lat))
            if math.hypot(x,z)<1300:
                self.data[label][2].append([round(x*10),round(z*10)])

    def way(self,w):
        if len(w.nodes)<2 or not w.nodes[0].location.valid():return
        x,y=w.nodes[0].lon,w.nodes[0].lat
        near=self.bins.get((int(x*50),int(y*50)))
        if not near:return
        house=w.tags.get('building')
        road=w.tags.get('highway')
        if not (house and w.is_closed() and len(w.nodes)>3) and not road:return
        if house in ['roof','no','ruins','construction','shed']:return
        for label,lon,lat,local in near:
            if math.hypot(x-lon,y-lat)>.014:continue
            coords=local([(n.lon,n.lat) for n in w.nodes if n.location.valid()])
            if len(coords)<2:continue
            buildings,roads,_=self.data[label]
            if house and w.is_closed() and len(coords)>3:
                poly=shp.Polygon(coords)
                if not poly.is_valid or poly.area<42:continue
                if poly.centroid.distance(shp.Point(0,0))>980:continue
                levels=numeric(w.tags.get('building:levels'))
                height=numeric(w.tags.get('height')) or ((levels*3.1) if levels else (4.4 if poly.area<200 else 7))
                if not 2.5<height<100:continue
                outline=poly.simplify(.65).exterior.coords[:-1]
                kind=1 if w.tags.get('name')=='The Nai Harn' else 2 if house in ['temple','shrine'] else 0
                buildings.append([round(height*10),kind,*[round(n*10) for xy in outline for n in xy]])
            elif road and road not in ('steps','cycleway','path','footway','track','construction'):
                line=shp.LineString(coords).simplify(.9)
                if line.distance(shp.Point(0,0))>1100:continue
                width=4 if road in ('service','living_street') else 6 if road in ('residential','unclassified') else 8
                roads.append([width,*[round(n*10) for xy in line.coords for n in xy]])

if __name__=='__main__':
    data=Settlements()
    data.apply_file(sys.argv[1],locations=True,idx='flex_mem',filters=[osm.filter.KeyFilter('building','highway','generator:source')])
    for label,geos in data.data.items():
        print(label,*[len(x) for x in geos])
        (ROOT/'public/coasts'/f'{label}.sites').write_bytes(gzip.compress(json.dumps(geos,separators=(',',':')).encode(),mtime=0))
