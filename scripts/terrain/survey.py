"""Audit the local shoreline normal, anchoring landmark names, and the distance
of each reference point from a mapped beach. Distances are in metres."""
import json, math
from pathlib import Path
import numpy as np
from shapely import LineString, Point, Polygon, STRtree, MultiLineString
from shapely.ops import nearest_points, linemerge
from terrain_tiles import locations
from dataclasses import dataclass

@dataclass
class Atlas:
    def __init__(self):
        features, self.labels=json.loads(Path('shores.json').read_text())
        features.extend(json.loads(Path('more.json').read_text()))
        self.features=[(k,i,name,LineString(points)) for k,i,name,points in features]
        self.index=STRtree([p[3] for p in self.features])

    def near(self,lon,lat,radius):
        return [self.features[i] for i in self.index.query(Point(lon,lat).buffer(radius))]

def frame(lon,lat,heading=0):
    a=math.radians(heading)
    metres=np.diag([111319.49*math.cos(math.radians(lat)),111319.49])
    matrix=metres@np.array([[math.cos(a),-math.sin(a)],[-math.sin(a),-math.cos(a)]])
    def local(points):
        return (np.asarray(points)-[lon,lat])@matrix
    def absolute(points):
        return np.asarray(points)@np.linalg.inv(matrix)+[lon,lat]
    return local,absolute

def normal_at(line,distance,radius=85):
    a,b=line.interpolate(max(0,distance-radius)),line.interpolate(min(line.length,distance+radius))
    return math.degrees(math.atan2(a.y-b.y,a.x-b.x))%360

if __name__=='__main__':
    atlas=Atlas()
    print(len(atlas.features))
    for label,(lon,lat,bearing) in locations().items():
        local,absolute=frame(lon,lat)
        features=atlas.near(lon,lat,.065)
        lines=[LineString(local(line.coords)) for k,_,_,line in features if k=='coastline']
        merged=linemerge(MultiLineString(lines),directed=True)
        lines=list(merged.geoms) if hasattr(merged,'geoms') else [merged]
        centre=Point(0,0)
        coast=min(lines,key=centre.distance)
        pos=coast.project(centre)
        anchor=coast.interpolate(pos)
        n=normal_at(coast,pos)
        print(f'{label:29s} offset {anchor.distance(centre):5.0f}m normal {n:5.1f} (was {bearing:.0f})', *np.round(absolute(anchor.coords[0]),6))
        found=[]
        for kind,num,name,line in features:
            if kind not in ('beach','sand'):continue
            shape=Polygon(local(line.coords))
            if shape.is_empty:continue
            p=shape.centroid
            found.append((round(shape.distance(centre)),f'#{num} {name} ~{round(shape.length/2)}m', *np.round(absolute(p.coords[0]),6).tolist()))
        for name,x,y in atlas.labels:
            if abs(lon-x)+abs(lat-y)<.04:found.append((round(np.linalg.norm(local([x,y]))),str(name),x,y))
        for row in sorted(found)[:3]:
            print('   ',*row)
