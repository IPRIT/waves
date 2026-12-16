"""Decode each delivered frame and the sound; inspect cuts and still periods."""
from pathlib import Path
import argparse
import json
import re
from subprocess import run, PIPE
import numpy as np
from finish import CUTS


def measure(ffmpeg, path):
    args = [ffmpeg, "-hide_banner", "-nostdin", "-xerror", "-i", str(path)]
    result=run([*args, "-vf","scale=117:208:flags=area,format=gray", "-fps_mode","passthrough",
                "-an","-f","rawvideo","-"],stdout=PIPE,stderr=PIPE,check=True)
    metadata=result.stderr.decode()
    assert "1080x1920" in metadata and "60 fps" in metadata and "Duration: 00:00:30.00" in metadata
    assert "Video: h264" in metadata and "Audio: aac" in metadata and "48000 Hz, stereo" in metadata
    frames=np.frombuffer(result.stdout,dtype=np.uint8).reshape(-1,208,117)
    assert frames.shape[0]==1800
    luma=frames.mean(axis=(1,2))
    changes=np.abs(np.diff(frames.astype(np.int16),axis=0)).mean(axis=(1,2))
    levels=run([*args, "-vn", "-af","ebur128=peak=true:framelog=verbose", "-f","null","-"],
              stderr=PIPE,text=True,check=True).stderr
    lufs=float(re.findall(r"I:\s+(-?[\d.]+) LUFS",levels)[-1])
    tp=float(re.findall(r"Peak:\s+(-?[\d.]+) dBFS",levels)[-1])
    assert -18<lufs< -14 and tp<-.8
    assert luma.min()>6 and luma.max()<245
    jumps=sorted(((i+1,round(float(changes[i]),2)) for i in np.argsort(changes)[-12:]),reverse=False)
    return dict(name=path.name,frames=len(frames),lufs=lufs,peak=tp,
                light=[round(float(luma.min()),1),round(float(luma.max()),1)],
                staticFrames=int((changes==0).sum()), motion=[round(float(x),3) for x in np.percentile(changes,[0,50,98])],
                largeChanges=[f"{t/60:.2f} {v}" for t,v in jumps])


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("folder",type=Path)
    p.add_argument("--ffmpeg",default="ffmpeg")
    p.add_argument("--log",type=Path)
    args=p.parse_args()
    output=[]
    for num,name,_,_ in CUTS:
        result=measure(args.ffmpeg,args.folder / ("Waveorbis-"+num+"-"+name+".mp4"))
        print(result,flush=True)
        output.append(result)
    if args.log:
        args.log.write_text(json.dumps(output,indent=2,ensure_ascii=False)+"\n")
