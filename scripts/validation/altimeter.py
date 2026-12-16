"""Reproducible offshore check, never a proxy score for beach safety.

Download the first 27 days of an orbital repeat and only the dates of
overflights for subsequent repeats. Cache all inputs outside the app.
Processing of NetCDF is serial; libnetcdf is not thread-safe.
"""
from pathlib import Path
import math,datetime as dt,json,sys
from concurrent.futures import ThreadPoolExecutor
from urllib.request import urlopen
import numpy as np
from netCDF4 import Dataset

START=dt.date(2025,12,1)
STOP=dt.date(2026,12,1)
MISSIONS=['3a','3b']
TARGETS={'phuket':(7.85,97.97),'samui':(9.49,100.49),'bali':(-9.148,115.14)}
CACHE=Path(sys.argv[1])
CACHE.mkdir(exist_ok=True,parents=True)
EPOCH=dt.datetime(1985,1,1,tzinfo=dt.timezone.utc)
ROOT='https://coastwatch.noaa.gov/data/pub0010/lsa/johnk/coastwatch/'

def get(pair):
    m,date=pair
    key=m+'_'+date.strftime('%Y%m%d')+'.nc'
    path=CACHE/key
    if path.exists():return path
    for attempt in range(2):
        try:
            with urlopen(ROOT+m+'/'+key,timeout=42) as response:
                data=response.read()
                if len(data)<5000 or data[:3] not in [b'CDF',b'\x89HD']:raise ValueError('not NetCDF')
                path.write_bytes(data)
                return path
        except Exception as e:
            if attempt==1:print(key,str(e)[:65],flush=True)
    return None

def measure(path):
    if not path:return []
    with Dataset(path) as file:
        lat=file.variables['lat'][:].filled(np.nan)
        lon=file.variables['lon'][:].filled(np.nan)
        measurements=file.variables['swh'][:].filled(np.nan)
        times=file.variables['time'][:].filled(np.nan)
    records=[]
    for site,(y,x) in TARGETS.items():
        d=np.hypot((lat-y)*111.32,(lon-x)*111.32*math.cos(math.radians(y)))
        # Restrict to the exposed side of each island and exclude the last
        # kilometres of nearshore radar contamination. No clipping against
        # the forecast. At least three valid returns per pass are required.
        accessible=(lon<98.17 if site=='phuket' else lon>100.22 if site=='samui' else lat< -8.997)
        idx=np.where((d<=55)&accessible&np.isfinite(times)&(measurements>0)&(measurements<20))[0]
        if len(idx)<3:continue
        for seq in np.split(idx,np.where(np.diff(times[idx])>60)[0]+1):
            if len(seq)<3:continue
            stamp=EPOCH+dt.timedelta(seconds=float(np.median(times[seq])))
            heights=measurements[seq]
            records.append(dict(site=site,source=path.name,time=stamp.isoformat(timespec='seconds'),
                returns=len(seq),lat=round(float(np.median(lat[seq])),4),lon=round(float(np.median(lon[seq])),4),
                distance_km=round(float(np.median(d[seq])),2),swh_m=round(float(np.median(heights)),4)))
    return records

def go():
    def fetch(inputs):
        with ThreadPoolExecutor(4) as pool:
            return [(pair,measure(path),path is not None) for pair,path in zip(inputs,pool.map(get,inputs))]
    first=[(m,START+dt.timedelta(days=i))for m in MISSIONS for i in range(27)]
    results=fetch(first)
    repeat=set()
    for (m,date),records,ok in results:
        if not ok or records:
            repeat.add((m,date))
            for r in records:
                h=int(r['time'][11:13])
                if h==0 or h==23:repeat.add((m,date+dt.timedelta(days=1 if h==23 else -1)))
    remaining=sorted({(m,date+dt.timedelta(days=27*j))for m,date in repeat for j in range(1,14)
                      if START+dt.timedelta(days=27)<=date+dt.timedelta(days=27*j)<STOP})
    print('Dates in follow-up sample',len(remaining),flush=True)
    results+=fetch(remaining)
    samples=sorted((r for _,records,_ in results for r in records),key=lambda r:r['time'])
    report={'targets':TARGETS,'source':ROOT,'begin':str(START),'endExclusive':str(STOP),
      'files':len(results),'unavailable':sum(not ok for _,_,ok in results),'samples':samples}
    (CACHE/'passes.json').write_text(json.dumps(report,indent=2)+'\n')
    print({k:sum(r['site']==k for r in samples) for k in TARGETS}, 'total passes',len(samples),flush=True)
if __name__=='__main__':go()
