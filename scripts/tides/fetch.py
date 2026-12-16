"""Public annual tide predictions. Keep originals local, not in the web bundle."""
import re, subprocess, concurrent.futures
from pathlib import Path
CODES=['TN','TM','TT','KB','SM','SK','HH','KL','PR','LG','SH','MP']
def download(url,dest):
    if not Path(dest).exists():
        subprocess.run(['curl','-fsSL','--max-time','60','--retry','2',url,'-o',dest],check=True)
    return dest

if __name__=='__main__':
    jobs={}
    for end,slug in [(26,'waterlaveltable'),(27,'waterlevel2027')]:
        path=download('https://hydro.navy.mi.th/'+slug,'tide%d.html'%end)
        links=re.findall('href="(https://hydro.navy.mi.th/[^"]+?/[A-Za-z]+20'+str(end)+r'\.pdf)"',Path(path).read_text(),flags=re.I)
        for link in links:
            name=link.split('/')[-1]
            if name[:-8] in CODES:jobs[name]=link
        print(end,len(links),[link.split('/')[-1] for link in links],flush=True)
    with concurrent.futures.ThreadPoolExecutor(3) as pool:
        for file in pool.map(lambda name:download(jobs[name],name),jobs):
            print(file,Path(file).stat().st_size,flush=True)
