"""Public coastal elevations from Maarten Pronk (2024), DeltaDTM v1.1,
doi:10.4121/21997565.v4 (CC BY 4.0). See docs/sources.md for credits.
Cache individual one-degree tiles. Never download the 17 GB regional file.
"""
from functools import lru_cache
import argparse
import io
import json
import math
from pathlib import Path
import struct
import subprocess
import zipfile
import zlib

import numpy as np
from terrain_tiles import ROOT, locations

URL = ('https://data.4tu.nl/file/1da2e70f-6c4d-4b03-86bd-b53e789cc629/'
       '672eba4c-1334-44c6-8119-8879ded25912')
SIZE = 17279481550
TAIL = 1_000_000


def name(x,y):
    return f'DeltaDTM_v1_1_{"N" if y>=0 else "S"}{abs(y):02d}E{x:03d}.tif'


def bytes_at(start,count):
    r = subprocess.run(['curl','-fsSL','--max-time','90','--retry','2',
        '--max-filesize',str(count+1),'--range',f'{start}-{start+count-1}',URL],
        check=True,stdout=subprocess.PIPE)
    assert len(r.stdout)==count
    return r.stdout


def tile_ids():
    beaches=locations()
    beaches.update(json.loads((ROOT/'src/engine/coordinates.json').read_text()))
    result=set()
    for x,y,_ in beaches.values():
        for i in range(math.floor(x-.12),math.floor(x+.12)+1):
            for j in range(math.floor(y-.12),math.floor(y+.12)+1):
                result.add((i,j))
    return sorted(result)


def fetch(folder,tiles):
    folder.mkdir(exist_ok=True,parents=True)
    index=folder/'directory.bin'
    if not index.exists():index.write_bytes(bytes_at(SIZE-TAIL,TAIL))
    with zipfile.ZipFile(io.BytesIO(index.read_bytes())) as listing:
        items={entry.filename:entry for entry in listing.infolist()}
    for x,y in tiles:
        location=folder/name(x,y)
        entry=items.get(location.name)
        if not entry:
            print(location.name,'outside Asia coverage')
            continue
        if location.is_file() and zlib.crc32(location.read_bytes())==entry.CRC:continue
        pos=SIZE-TAIL+entry.header_offset
        assert entry.file_size<80_000_000 and 0<=pos<SIZE
        pack=bytes_at(pos,entry.compress_size+1024)
        assert pack[:4]==b'PK\x03\x04'
        start=30+sum(struct.unpack_from('<HH',pack,26))
        raw=pack[start:start+entry.compress_size]
        if entry.compress_type==zipfile.ZIP_DEFLATED:raw=zlib.decompress(raw,-15)
        assert len(raw)==entry.file_size and zlib.crc32(raw)==entry.CRC
        location.write_bytes(raw)
        print(location.name,len(raw),flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('folder',type=Path)
    parser.add_argument('--phuket',action='store_true')
    args=parser.parse_args()
    fetch(args.folder,[(98,7),(98,8)] if args.phuket else tile_ids())
