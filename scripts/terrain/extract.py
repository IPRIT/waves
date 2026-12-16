"""Extract coastlines, sand and inland water from a Geofabrik OSM PBF.
Run in a temporary working directory. Only the derived beach grids ship.
"""
import json, sys
from pathlib import Path
import osmium as osm

def in_region(x,y):
    return (97.5<x<103 and 5.75<y<14) or (114<x<116 and -9.5<y<-7.5)
class Shores(osm.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.lines = []
        self.areas = []
        self.labels = []

    def area(self, a):
        if a.from_way() or a.tags.get('natural') not in ('water','beach','reef','sand'):
            return
        for ring in a.outer_rings():
            if not ring[0].location.valid() or not in_region(ring[0].lon,ring[0].lat):
                continue
            coords=[(n.lon,n.lat) for n in ring if n.location.valid()]
            if len(coords)>3:
                self.areas.append([a.tags.get('natural'),-a.orig_id(),a.tags.get('name:en',a.tags.get('name')),coords])

    def node(self, n):
        if n.tags.get('natural') == 'beach':
            self.labels.append([n.tags.get('name:en', n.tags.get('name')), n.location.lon, n.location.lat])

    def way(self, w):
        kind = w.tags.get('natural')
        if kind not in ('coastline', 'beach', 'sand', 'water', 'bay', 'reef'):
            return
        if w.tags.get('water') in ('swimming_pool', 'basin', 'pond') and not w.tags.get('name'):
            return
        if len(w.nodes) < 2:
            return
        if not w.nodes[0].location.valid():
            return
        lon, lat = w.nodes[0].lon, w.nodes[0].lat
        if not in_region(lon,lat):
            return
        coords = [(n.lon, n.lat) for n in w.nodes if n.location.valid()]
        if len(coords) < 2:
            return
        if kind != 'coastline' and not w.is_closed():
            return
        self.lines.append([kind, w.id, w.tags.get('name:en', w.tags.get('name')), coords])

if __name__ == '__main__':
    dataset = Shores()
    dataset.apply_file(sys.argv[1] if len(sys.argv)>1 else 'thailand.osm.pbf', locations=True, idx='flex_mem')
    Path('more.json').write_text(json.dumps(dataset.areas,ensure_ascii=False))
    print('Ways',len(dataset.lines),'names',len(dataset.labels))
    Path('shores.json').write_text(json.dumps([dataset.lines,dataset.labels], ensure_ascii=False))
