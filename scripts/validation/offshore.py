"""Compare the ocean input (not the shoreline) to independent pass medians.
Local windows are fixed before analysis. Use UTC and identical valid samples
for the +24/+72-hour fields and persistence. No offset/scale fitting to test.
"""
from pathlib import Path
import math,datetime as dt,json,sys
from urllib.request import urlopen
from urllib.parse import urlencode
import numpy as np
from altimeter import TARGETS,START,STOP,CACHE

OUT=Path(__file__).resolve().parents[2]/'docs/checks'
OUT.mkdir(exist_ok=True,parents=True)
BASE='https://marine-api.open-meteo.com/v1/marine'
LEADS=['wave_height','wave_height_previous_day1','wave_height_previous_day3']
SPLIT='2026-06-01'

def request(site):
    path=CACHE/(site+'-forecast.json')
    if not path.exists():
        lat,lon=TARGETS[site]
        url=BASE+'?'+urlencode({'latitude':lat,'longitude':lon,'timezone':'UTC','cell_selection':'sea',
            'start_date':str(START-dt.timedelta(days=3)),'end_date':str(STOP),'hourly':','.join(LEADS)})
        with urlopen(url,timeout=60)as resp:
            obj=json.load(resp)
            assert all(key in obj['hourly']for key in LEADS)
            obj['request']=url
            path.write_text(json.dumps(obj))
    data=json.loads(path.read_text())
    hourly=data['hourly']
    time=hourly['time']
    count=[sum(x is not None for x in hourly[k]) for k in LEADS]
    print(site,len(time),count,flush=True)
    records={stamp:[hourly[k][j] for k in LEADS]for j,stamp in enumerate(time)}
    return records,{k:data[k]for k in ('latitude','longitude','request')}

def score(x):
    a=np.asarray(x)
    return dict(n=len(x),mae=round(float(np.mean(abs(a))),4),bias=round(float(np.mean(a)),4),
       rmse=round(float(np.sqrt(np.mean(a*a))),4),p90=round(float(np.quantile(abs(a),.9)),4))

def evaluate(data):
    out={}
    for name in ['day0','day1','day3','persistence1','persistence3']:
        out[name]=score([r[name]-r['swh_m'] for r in data])
    return out

fields={};metadata={}
for site in TARGETS:fields[site],metadata[site]=request(site)
if '--prefetch' in sys.argv:sys.exit(0)
passes=json.loads((CACHE/'passes.json').read_text())
assert passes['begin']==str(START) and passes['endExclusive']==str(STOP)
samples=[]
for sample in passes['samples']:
    site=sample['site'];timeline=fields[site]
    when=dt.datetime.fromisoformat(sample['time'])
    hour=(when+dt.timedelta(minutes=30)).replace(minute=0,second=0,microsecond=0)
    def row(ago):return timeline.get((hour-dt.timedelta(days=ago)).strftime('%Y-%m-%dT%H:%M'),[None]*3)
    values=row(0)+[row(1)[0],row(3)[0]]
    if any(v is None or not math.isfinite(v) for v in values):continue
    samples.append(dict(**sample,**dict(zip(['day0','day1','day3','persistence1','persistence3'],values))))
report={'method':'Fixed offshore points vs. pass medians, nearest UTC hour. No beach observations.',
    'units':'metres','start':str(START),'endExclusive':str(STOP),'archive':passes['source'],
    'fileCount':passes['files'],'fileErrors':passes['unavailable'],'passes':len(passes['samples']),
    'oceanCells':metadata,'bySite':{},'passPairs':samples}
for k in [*TARGETS,'all']:
    rows=[r for r in samples if k=='all'or r['site']==k]
    if not rows:continue
    report['bySite'][k]={}
    for key,rs in [('full',rows),('dec-may',[r for r in rows if r['time']<SPLIT]),('jun-nov',[r for r in rows if r['time']>=SPLIT])]:
        if not rs:continue
        report['bySite'][k][key]=evaluate(rs)
        print(k,key,len(rs),{n:x['mae']for n,x in report['bySite'][k][key].items()})
assert len(samples)>10
(OUT/'offshore.json').write_text(json.dumps(report,indent=2)+'\n')
