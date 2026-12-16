"""Generate eight-constituent regional tides for Bali in metres.

The southern cell uses Benoa B gauge 163, limited to observations before
2025 in WITA. The other cells use a regularised fit to 92 model days.
The zero is an application reference, never a chart datum.
"""
from datetime import datetime, timezone
from pathlib import Path
import csv
import hashlib
import json
import numpy as np
from fetch import download
from fit import design_hours, ROOT, NAMES

OCEAN = ('https://marine-api.open-meteo.com/v1/marine?latitude=-8.82,-8.65,-8.85,-8.2'
         '&longitude=115.045,115.435,115.21,115.2&hourly=sea_level_height_msl'
         '&timezone=UTC&start_date=2026-09-14&end_date=2026-12-14&cell_selection=sea')
GAUGE = ('https://uhslc.soest.hawaii.edu/erddap/tabledap/global_hourly_rqds.csv?'
         'time,sea_level,station_name,uhslc_id&uhslc_id=163&time%3E=2015-01-01T00:00:00Z'
         '&time%3C2025-01-01T00:00:00Z')
EPOCH = datetime(2000, 1, 1, 12, tzinfo=timezone.utc)
SECTORS = [('west', 'запад'), ('east', 'восток'), ('south', 'юг'), ('north', 'север')]


def hours(iso):
    date = datetime.fromisoformat(iso.replace('Z', '+00:00'))
    return (date.replace(tzinfo=timezone.utc) - EPOCH).total_seconds() / 3600


def model_series(item):
    series = item['hourly']
    assert item['timezone'] in ('UTC', 'GMT')
    assert series['time'][0] == '2026-09-14T00:00'
    t = np.array([hours(k) for k in series['time'][:92 * 24]])
    y = np.array(series['sea_level_height_msl'][:92 * 24], dtype=float)
    assert np.isfinite(y).all() and len(y) == 92 * 24
    y -= np.mean(y)
    x = design_hours(t)[:, :17]
    # K2/S2 and K1/P1 are close in frequency. Regularise on a short record.
    co = np.linalg.solve(x.T @ x + np.eye(17) * 3, x.T @ y)
    return np.r_[co, np.zeros(4)], y, round(float(-np.min(y)) + .05, 2)


def benoa_series():
    data = Path(download(GAUGE, 'benoa-rqds.csv'))
    rows = []
    with data.open() as f:
        reader = csv.reader(f)
        next(reader)
        next(reader)
        for stamp, value, _, station in reader:
            assert station == '163'
            if stamp >= '2024-12-31T16:00:00Z' or not value:
                continue
            if np.isfinite(float(value)):
                rows.append((hours(stamp), float(value) / 1000))
    t, y = np.asarray(rows).T
    assert len(t) >= 60000 and np.all(np.diff(t) > 0)
    x = design_hours(t)
    co = np.linalg.lstsq(x, y, rcond=None)[0]
    meta = dict(source=GAUGE, sha256=hashlib.sha256(data.read_bytes()).hexdigest(),
                readings=len(t), endExclusive='2025-01-01T00:00:00+08:00',
                gaugeMeanM=round(float(co[0]), 6))
    (ROOT / 'docs/checks/benoa-fit.json').write_text(json.dumps(meta, indent=2) + '\n')
    # Preserve the app's original reference so manual water levels are comparable.
    return co, x @ co - co[0], 1.6


def station(sector, area, co, y, zero):
    harmonics = {}
    for i, key in enumerate(NAMES):
        a, b = co[1+2*i:3+2*i]
        harmonics[key] = dict(amplitudeM=round(float(np.hypot(a, b)), 5),
                              phaseLagDeg=round(float(np.degrees(np.arctan2(b, a)) % 360), 4))
    name = 'bali_' + sector
    return dict(id=name, code=name, nameRu='Бали, ' + area, regime='semidiurnal', meanLevelM=zero,
                refMinM=round(float(np.quantile(y, .005)) + zero, 2),
                refMaxM=round(float(np.quantile(y, .995)) + zero, 2),
                seasonal=np.round(co[17:], 6).tolist(), harmonics=harmonics)


if __name__ == '__main__':
    samples = json.loads(Path(download(OCEAN, 'sea-level.json')).read_text())
    assert len(samples) == len(SECTORS)
    out = {}
    for item, (sector, area) in zip(samples, SECTORS):
        parameters = benoa_series() if sector == 'south' else model_series(item)
        out['bali_' + sector] = station(sector, area, *parameters)
    (ROOT / 'src/engine/baliTides.json').write_text(json.dumps(out, indent=2, ensure_ascii=False) + '\n')
