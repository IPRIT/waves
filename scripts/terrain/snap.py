"""Snap new sites to a continuous seaward-facing part of a surveyed OSM way."""
from survey import Atlas,frame,normal_at
from terrain_tiles import ROOT
from shapely import Point,LineString,MultiLineString
from shapely.ops import linemerge
import numpy as np
import json,sys,math
path=ROOT/'src/engine/coordinates.json'
entries=json.loads(path.read_text())
atlas=Atlas()
for name,(x,y,heading) in entries.items():
 if (y<0)!=('bali' in sys.argv):continue
 local,absolute=frame(x,y)
 lines=linemerge(MultiLineString([LineString(local(line.coords)) for k,_,_,line in atlas.near(x,y,.06) if k=='coastline']),directed=True)
 candidates=[]
 for l in list(lines.geoms) if hasattr(lines,'geoms') else [lines]:
  if l.length<300:continue
  start=l.project(Point(0,0))
  for offset in range(-400,401,4):
   pos=max(0,min(l.length,start+offset));a=l.interpolate(pos)
   n=normal_at(l,pos,64)
   def diff(d):return abs((d+180)%360-180)
   error=diff(n-heading)*1.6+diff(normal_at(l,pos,8)-n)*3+diff(normal_at(l,pos,25)-n)*2
   score=a.distance(Point(0,0))+error
   candidates.append((score,a,n))
 score,a,n=min(candidates,key=lambda x:x[0])
 data=[*np.round(absolute(a.coords[0]),7).tolist(),round(n)%360]
 print(name,'move',round(a.distance(Point(0,0))),data)
 entries[name]=data
path.write_text(json.dumps(entries,indent=2)+'\n')
