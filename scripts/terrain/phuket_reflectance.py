"""Read the WorldCover 2021 Sentinel-2 spectral windows needed by the island."""
import reflectance as s2
from concurrent.futures import ThreadPoolExecutor
s2.requests={}
for y,rows in ((7,range(0,4)),(8,range(8,12))):
    s2.requests[98,y]=[(1,i,j) for i in range(2,7) for j in rows]
with ThreadPoolExecutor(2) as pool:
    list(pool.map(s2.bands,s2.requests))
