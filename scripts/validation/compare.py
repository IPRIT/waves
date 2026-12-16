"""Common-sample comparison against the same overflights, not used to fit weights."""
from altimeter import START,STOP,CACHE,TARGETS
from pathlib import Path
from urllib.request import urlopen
from urllib.parse import urlencode
from urllib.error import HTTPError
import datetime as dt
import numpy as np
import json
from time import sleep
OUT=Path(__file__).resolve().parents[2]/'docs/checks'
pairs=json.loads((OUT/'offshore.json').read_text())['passPairs']
def query(site,model):
    key=CACHE/(site+'-'+model+'.json')
    if not key.exists():
        lat,lon=TARGETS[site]
        url='https://marine-api.open-meteo.com/v1/marine?'+urlencode({'latitude':lat,'longitude':lon,
            'hourly':'wave_height_previous_day1,wave_height_previous_day3','start_date':str(START),
            'end_date':str(STOP),'timezone':'UTC','models':model,'cell_selection':'sea'})
        for trial in range(3):
            try:
                with urlopen(url,timeout=60)as response:raw=json.load(response)
                raw['request']=url
                key.write_text(json.dumps(raw))
                break
            except HTTPError as e:
                print(site,model,e.code,e.read(195),flush=True)
                if e.code<500 and e.code!=429:return {}
                sleep([7,20,45][trial])
    if not key.exists():return {}
    data=json.loads(key.read_text())['hourly']
    return dict(zip(data['time'],zip(data['wave_height_previous_day1'],data['wave_height_previous_day3'])))
report={}
models=['meteofrance_wave','ecmwf_wam025','ncep_gfswave025']
for site in TARGETS:
    inputs={k:query(site,k)for k in models}
    active=[k for k in models if inputs[k]]
    rows=[]
    for p in pairs:
        if p['site']!=site:continue
        hour=(dt.datetime.fromisoformat(p['time'])+dt.timedelta(minutes=30)).strftime('%Y-%m-%dT%H:00')
        values={k:inputs[k].get(hour,[None,None])for k in active}
        if any(v is None for pair in values.values()for v in pair):continue
        values['default']=[p['day1'],p['day3']]
        values['persistence']=[p['persistence1'],p['persistence3']]
        rows.append((p['time'],p['swh_m'],values))
    print(site,len(rows),flush=True)
    report[site]={}
    for key,rs in [('full',rows),('dec-may',[r for r in rows if r[0]<'2026-06-01']),('jun-nov',[r for r in rows if r[0]>='2026-06-01'])]:
        if not rs:continue
        score={k:np.round(np.mean([np.abs(np.array(v[k])-alt)for _,alt,v in rs],axis=0),4).tolist() for k in rs[0][2]}
        report[site][key]={'n':len(rs),'meanAbsoluteErrorM':score}
        print(key,score,flush=True)
(OUT/'comparison.json').write_text(json.dumps(report,indent=2)+'\n')
