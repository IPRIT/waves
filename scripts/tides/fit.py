"""Estimate local tidal coefficients from Thai Hydrographic Department
predictions, not tide-gauge observations. 2027 is reserved for validation."""
from pathlib import Path
import numpy as np
from datetime import datetime, timedelta, timezone
import calendar, json, os, re, subprocess
from fetch import CODES
ROOT=Path(__file__).resolve().parents[2]
NAMES=['M2','S2','N2','K2','K1','O1','P1','Q1']
SITES={
 'TN':('phuket_west','Ко Тапхао Ной, Пхукет'),
 'TM':('khaolak','Ао Тап Ламу'),
 'TT':('lipe','Ко Тарутао'),
 'KB':('krabi','Краби'),
 'SM':('samui','Самуи'),
 'SK':('songkhla','Сонгкхла'),
 'HH':('huahin','Хуахин'),
 'KL':('kolak','Ко Лак, Прачуап'),
 'PR':('rayong_chang','Районг'),
 'LG':('chang','Лаем Нгоп'),
 'SH':('sattahip','Саттахип'),
 'MP':('tao','Ко Маттапхон'),
}

def parse(code,year):
    pdf=Path(f'{code}{year}.pdf')
    if not pdf.exists():raise FileNotFoundError(pdf)
    txt=pdf.with_suffix('.txt')
    if not txt.exists():
        subprocess.run([os.environ.get('PDFTOTEXT','pdftotext'),'-layout',str(pdf),str(txt)],check=True)
    hours=[]
    pages=[page for page in txt.read_text().split('\f') if len(page.strip())>500][-12:]
    for month,page in enumerate(pages,1):
        block=[]
        for line in page.splitlines():
            readings=re.findall(r'-?\d\.\d',line)
            if len(readings)!=24:continue
            if int(line.strip().split()[0])!=len(block)+1:raise ValueError((code,year,month,line))
            block.append(list(map(float,readings)))
        assert len(block)==calendar.monthrange(year,month)[1],(code,month,len(block))
        hours.extend(block)
    assert len(hours)==365
    return np.array(hours).ravel()

def design(year):
    start=datetime(year,1,1,tzinfo=timezone(timedelta(hours=7)))
    t=(start-datetime(2000,1,1,12,tzinfo=timezone.utc)).total_seconds()/3600+np.arange(8784 if calendar.isleap(year) else 8760)
    return design_hours(t)

def design_hours(t):
    """Hours from J2000, including gaps in individual station records."""
    s=218.3164477+.54901653*t
    h=280.4664567+.04106864*t
    p=83.3532465+.00464183*t
    N=np.radians(125.0445222-.00220641*t)
    T=15*t
    tau=T+h-s
    c=np.cos(N)
    q=np.sin(N)
    c2=np.cos(N*2)
    q2=np.sin(N*2)
    fm=1.0004-.0373*c+.0002*c2
    um=-2.14*q
    fo=1.0089+.1871*c-.0147*c2
    uo=10.8*q-1.34*q2
    amp=[fm,1,fm,1.0241+.2863*c+.0083*c2,1.006+.115*c-.0088*c2,fo,1,fo]
    phase=[2*tau+um,2*T,2*tau-s+p+um,2*(T+h)-17.74*q+.68*q2,T+h-90-8.86*q+.68*q2,T+h-2*s+90+uo,T-h+90,T+h-3*s+p+90+uo]
    columns=[np.ones_like(t)]
    for a,v in zip(amp,phase):
        columns.extend([a*np.cos(np.radians(v)),a*np.sin(np.radians(v))])
    # The annual and semiannual cycles of mean level are not diurnal tides.
    for n in (1,2):
        columns.extend([np.cos(n*t*2*np.pi/8765.82),np.sin(n*t*2*np.pi/8765.82)])
    return np.array(columns).T

def fit():
    train,test=design(2026),design(2027)
    result={}
    for code in CODES:
        key,name=SITES[code]
        target=parse(code,2026)
        validation=parse(code,2027)
        co=np.linalg.lstsq(train,target,rcond=None)[0]
        harmonics={}
        for i,k in enumerate(NAMES):
            a,b=co[1+2*i:3+2*i]
            harmonics[k]=dict(amplitudeM=round(float(np.hypot(a,b)),5),phaseLagDeg=round(float(np.degrees(np.arctan2(b,a))%360),4))
        H=lambda k:harmonics[k]['amplitudeM']
        form=(H('O1')+H('K1'))/(H('M2')+H('S2'))
        error=abs(test@co-validation)
        mae=float(np.mean(error))
        p90=float(np.quantile(error,.9))
        print(f'{code:3s} form {form:.2f} · 2027 MAE {mae:.3f}m · P90 |err| {p90:.3f}m · 15 Dec 2026 15:00 {target[-17*24+15]:.2f} {(train@co)[-17*24+15]:.2f}')
        result[key]=dict(id=key,code=code,nameRu=name,meanLevelM=round(float(co[0]),4),refMinM=float(np.quantile(target,.005)),refMaxM=float(np.quantile(target,.995)),regime='semidiurnal' if form<.5 else 'diurnal_mixed',harmonics=harmonics,seasonal=np.round(co[17:],6).tolist(),validationMaeM=round(mae,4),validationP90M=round(p90,4))
    (ROOT/'src/engine/tidalStations.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')

if __name__=='__main__':fit()
