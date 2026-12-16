"""Five original stereo cues. No external recordings, samples, or voice."""
from pathlib import Path
import math
import argparse
import wave
import numpy as np
from scipy.signal import butter, sosfilt, fftconvolve

SR, LEN = 48000, 30
N = SR * LEN
T = np.arange(N) / SR
TAU = np.pi * 2


def rms(x):
    return np.sqrt(np.mean(x*x) + 1e-14)


def band(x, lo, hi, order=2):
    return sosfilt(butter(order, (lo, hi), fs=SR, btype="bandpass", output="sos"), x, axis=0)


def smooth(t, a, b):
    u = np.clip((t-a)/(b-a), 0., 1.)
    return u*u*(3.-2.*u)


def octaves(midi):
    return 440 * 2 ** ((midi-69)/12)


# Contact times and distance to the listener. All events are in film seconds.
SURF = {
    1: ([(-.3,.33),(3.36,.63),(4.87,1.08),(9.9,.27),(13.66,.35),
         (16.71,.56),(19.9,.57),(22.55,.65),(23.84,1.17),(24.92,.75),(27.31,.45),(29.45,.49)],
        [(0,.76),(4.95,1),(5.4,.15),(8.6,.083),(11,.43),(16,.62),(21,.79),(23,1),(26,.75),(30,.61)]),
    2: ([(8.68,.22),(14.6,.32),(18.75,.41),(22.68,.63),(25.62,1.23),(28.92,.5)],
        [(0,.01),(4,.019),(8,.18),(11.3,.21),(15,.31),(18,.51),(22,.77),(26,1),(30,.86)]),
    3: ([(.2,.43),(2.46,.63),(5.15,.42),(7.63,.43),(9.36,.4),(11.38,.67),(12.47,.73),
         (16.1,.38),(19.45,1.18),(20.78,.74),(22.52,.38),(24.93,.36),(27.8,.65)],
        [(0,.52),(10,.62),(11.36,.86),(16.98,.93),(20,1),(21.64,.58),(25,.54),(27,.46),(30,.61)]),
    4: ([(-.33,.42),(3.05,.51),(6.12,.51),(8.63,.8),(11.55,.29),(14.52,.43),
         (16.53,.65),(19.24,1.1),(22.52,.5),(24.06,.82),(27.86,.68)],
        [(0,.43),(4.86,.54),(6,.89),(9,1),(11,.26),(15,.45),(16.4,.74),(19,.99),(21,.84),(26,1),(30,.78)]),
    5: ([(.49,.47),(2.82,.8),(4.25,.84),(7.8,.43),(9.32,.81),(12.3,.48),
         (14.63,.59),(17.93,.46),(20.86,.54),(24.15,1),(25.68,.89),(27.41,.55)],
        [(0,.66),(3.96,.86),(4.38,.44),(13.98,.52),(15,.54),(21,.96),(25.66,1),(26.87,.5),(30,.32)]),
}


class Score:
    def __init__(self, track):
        self.rng = np.random.default_rng(12604+track*127)
        self.track = track
        self.music = np.zeros((N,2))
        self.percussion = np.zeros((N,2))
        self.ocean = np.zeros((N,2))

    def noise(self, length, low, high, order=2):
        x = band(self.rng.standard_normal(length),low,high,order)
        return x/rms(x)

    def send(self, bus, at, x, gain, pan=0):
        i = int(at*SR)
        lf, rt = max(i,0), min(i+len(x),N)
        if lf>=rt:
            return
        s = x[lf-i:rt-i]*gain
        bus[lf:rt,0] += s*math.sqrt(.5-.5*pan)
        bus[lf:rt,1] += s*math.sqrt(.5+.5*pan)

    def sea(self):
        # The lower roll is correlated across the two ears. Each foamy lip
        # breaks into spatially scattered splashes, bubbles and a long tail.
        r = self.rng
        events, levels = SURF[self.track]
        distance = np.interp(T,*zip(*levels))
        low = self.noise(N,49,188)
        puff = .91+.16*np.sin(T*1.3)+.08*np.sin(T*2.35)
        for channel in range(2):
            texture = np.interp(T,np.linspace(0,30,148),r.uniform(.58,1.21,148))
            bed = .16*low+.14*self.noise(N,83,380)+.12*self.noise(N,249,978)+.064*self.noise(N,750,3810)
            self.ocean[:,channel] = bed*puff*(.73+.27*texture)+.015*self.noise(N,2940,10110)
        for i,(at,strength) in enumerate(events):
            length = r.uniform(3.2,5.3)
            t = T[:int(length*SR)]
            pan = r.uniform(-.42,.42)
            def wash(a,b,c):
                return smooth(t,0,a)*np.exp(-np.maximum(t-a,0)/b)*(1-smooth(t,c*.66,c))
            env = wash(.61,.71,length)
            low = self.noise(len(t),49,211)*env
            self.send(self.ocean, at-.58, low, .67*strength, pan*.47)
            for ear in [-1,1]:
                grain = np.interp(t,np.linspace(0,length,66),r.uniform(.46,1.31,66))
                mid = self.noise(len(t),194,898)*wash(.38,.93,length)*.43
                fizz = self.noise(len(t),670,4620)*wash(.88,1.3,length)*.33
                spray = self.noise(len(t),3270,11200)*wash(1.09,.94,length)*.15
                side = ear*.7+pan*.53
                self.send(self.ocean, at-.32+r.uniform(-.045,.045), (mid+fizz+spray)*(.71+.31*grain), strength, side)
            # Rolling breakers travel across the stereo field.
            for j in range(25):
                pos = j/25
                start = at+pos*1.48+r.uniform(-.21,.145)
                s = t[:int(SR*r.uniform(.09,.46))]
                impact = self.noise(len(s),r.uniform(145,571),r.uniform(1680,7210))
                impact *= smooth(s,0,r.uniform(.004,.045))*np.exp(-s*r.uniform(9.,22.))*(1-smooth(s,s[-1]*.6,s[-1]))
                self.send(self.ocean,start,impact,r.uniform(.045,.191)*strength,(1.6*pos-.8)*(-1 if i%2 else 1))
            for _ in range(165):
                s = t[:1712]
                f = 2**r.uniform(9.54,12.76)
                bell = np.sin(TAU*f*(s+.89*s*s))*np.exp(-s*r.uniform(135,400))
                self.send(self.ocean,at+r.uniform(.1,2.4),bell,r.uniform(.016,.099)*strength,r.uniform(-.9,.9))
        # Underwater cutaway: attenuate the short wavelengths.
        if self.track==5:
            submerged = smooth(T,3.98,4.46)*(1-smooth(T,14.18,14.89))
            muffled=band(self.ocean,43,366,3)
            self.ocean += (muffled-self.ocean)*submerged[:,None]
        self.ocean *= distance[:,None]

    def note(self, inst, onset, midi, level=.5, duration=2., pan=None):
        f = octaves(midi)
        r = self.rng
        if pan is None:
            pan = np.clip((midi-61)/41+r.uniform(-.08,.08),-.62,.62)
        duration = min(duration,N/SR-onset+.01)
        if duration<.025:
            return
        t = T[:int(SR*duration)]
        # Exponential decays, sympathetic partials and slight detuning emulate
        # soft hammers, mallets, tines, and gently bowed sustained notes.
        w = TAU*f*t
        if inst=="pad":
            for direction in [-1,1]:
                phase = w*(1+direction*.0021)+.14*np.sin(2.84*t+direction*.7)
                y = np.sin(phase)+.23*np.sin(2.002*phase)+.11*np.sin(phase*3.001)+.029*np.sin(phase*5.003)
                y *= smooth(t,0,.81)*(1-smooth(t,duration*.49,duration))
                self.send(self.music,onset,y,level*.49,pan*.45+direction*.45)
            return
        if inst=="bass":
            y = np.sin(w+.17*np.sin(w))*np.exp(-t*1.66)+.22*np.sin(2*w)*np.exp(-t*3)
            attack=.016
        elif inst=="tine":
            phase = w+.69*level*np.sin(2.003*w)*np.exp(-t*5.1)
            y = np.sin(phase+.007*np.sin(31*t))*np.exp(-t*1.32)
            y += .15*np.sin(2.001*w)*np.exp(-t*3.5)+.058*np.sin(w*4.11)*np.exp(-t*8.)
            y *= .94+.06*np.cos(28*t)
            attack=.008
        elif inst=="wood":
            y = np.sin(w)*np.exp(-t*5.35)+.16*np.sin(3.974*w)*np.exp(-t*24)+.067*np.sin(8.82*w)*np.exp(-t*41)
            y += .085*self.noise(len(t),390,4200)*np.exp(-t*110)
            attack=.0027
        elif inst=="felt":
            y=np.zeros_like(t)
            decay=.65+f*.00134
            for j, v in enumerate([1.,.52,.28,.128,.081,.069,.032,.018,.011],1):
                ph = w*j*(1.+j*j*.000054)
                y += v*(np.sin(ph)+.28*np.sin(ph*1.00175+.49))*np.exp(-t*decay*(.77+.22*j))
            y += .046*self.noise(len(t),410,2360)*np.exp(-t*41)
            attack=.0081
        elif inst=="drop":
            y = np.sin(w*(1.-.084*np.exp(-t*31)))*np.exp(-t*6.4)
            y += .14*np.sin(2.003*w)*np.exp(-t*21)
            attack=.0019
        elif inst=="glass":
            y=np.sin(w*(1+.00069*np.sin(t*4.3)))*np.exp(-1.48*t)
            y+=.22*np.sin(2.002*w)*np.exp(-t*3.1)+.067*np.sin(3.97*w)*np.exp(-5.3*t)
            attack=.019
        else:
            raise ValueError(inst)
        y *= smooth(t,0,attack)*(1-smooth(t,duration*.74,duration))
        self.send(self.music,onset,y,level,pan)

    def chord(self, inst, t, notes, level, length, strum=.018):
        for i, key in enumerate(notes):
            self.note(inst,t+i*strum,key,level*self.rng.uniform(.78,1.05),length)

    def tap(self, at, kind, value=.25, pan=0):
        t=T[:int(.41*SR)]
        if kind=="thump":
            y = np.sin(TAU*(53*t+1.24*(1-np.exp(-58*t))))*np.exp(-t*15.3)
            y += self.noise(len(t),120,1450)*np.exp(-t*92)*.091
        elif kind=="sand":
            y=self.noise(len(t),4360,10700)*np.exp(-t*24)*smooth(t,0,.013)
        elif kind=="rim":
            y=self.noise(len(t),650,3750)*.39*np.exp(-t*49)
            y+=np.sin(1217*TAU*t)*.46*np.exp(-t*82)+np.sin(TAU*t*668)*.56*np.exp(-t*59)
        else:
            y=self.noise(len(t),133,600)*np.exp(-t*48)
        y*=smooth(t,0,.002)*(1-smooth(t,.31,.405))
        self.send(self.percussion,at,y,value,pan)

    def phrase(self, inst, t, steps, duration, level=1):
        for i,(dt,pitch,v) in enumerate(steps):
            self.note(inst,t+dt,pitch,level*v,duration,self.rng.uniform(-.46,.46))

    def arrange(self):
        if self.track==1:
            # Warm electric piano, close to the tide. Leave the first
            # question unanswered musically until the beach appears.
            self.phrase("felt",0,[(.17,69,.19),(.95,76,.14),(1.43,74,.15),(2.65,66,.22)],2.3)
            self.chord("pad",.07,[38,57,64,69],.094,5.3)
            for i,(root,keys) in enumerate([(43,[59,62,66,69]),(47,[57,62,66,71]),(42,[57,61,64,69]),
                                               (40,[55,59,62,66]),(45,[55,59,62,64]),(38,[54,57,61,64])]):
                b=5.20+4.16*i
                self.note("bass",b,root,.49,2.95,0)
                self.chord("tine",b+.014,keys,.157,3.54,.034)
                self.chord("pad",b-.12,keys[:-1],.047,4.3)
                for beat in [1.49,2.74,4.02]:
                    if i==5 and beat>2:continue
                    self.note("tine",b+beat*.52,self.rng.choice(keys[-3:]),.088,1.79)
                if i<5:
                    self.note("bass",b+2.35,root+7,.20,1.87,-.04)
                    for beat in [0,4.56]:
                        self.tap(b+beat*.52,"thump",.24)
                    for beat in [2,6]:
                        self.tap(b+beat*.52+.016,"rim",.103,-.24)
                    for beat in [1,3,5,7]:
                        self.tap(b+beat*.52-.017,"sand",.039,.26)
            self.phrase("tine",26,[(.24,74,.22),(1.21,69,.17),(1.87,64,.18)],2.6)
            for t in (7.24,11.86,16.9,21.82):
                self.note("drop",t,81,.079,.52,.36)
        if self.track==2:
            # A quiet, wide suspended harmony resolves as the camera lands.
            for t,keys in [(0,[36,55,59,64,74]),(5.3,[41,57,60,64,67]),(10.9,[45,55,60,64,71]),
                           (16.6,[38,53,60,64,69]),(21.3,[43,55,59,62,69]),(25.46,[36,55,60,64,71])]:
                self.chord("pad",t-.55,keys,.17,7.88,.059)
                for j,k in enumerate(keys[1:]):
                    self.note("glass",t+1.23*j,k+12,.076+.026*j,3.05,(-1)**j*.45)
            self.phrase("tine",7.91,[(0,64,.24),(.89,67,.123),(3.31,72,.19),(5.47,69,.142)],2.51)
            for t,p in [(12.99,76),(15.58,72),(18.93,69),(21.64,67),(26.53,64),(27.13,72)]:
                self.note("drop",t,p,.17,1.3,0)
        if self.track==3:
            # Two complementary mallet lines, accented on the panel changes.
            notes=[[46,53,57,62,65],[43,50,53,58,65],[41,48,55,57,64],[48,55,58,62,65],
                   [46,53,57,62,65],[43,50,53,58,65],[41,48,55,57,64],[41,48,53,57,60]]
            for i,(root,a,b,c,d) in enumerate(notes):
                base=.045+3.68*i
                self.note("bass",base,root-12 if root>45 else root,.49,2.4,0)
                self.chord("tine",base,[a,b,c],.122,3.41)
                self.chord("pad",base-.27,[b,c,d],.068,4.)
                for j,(step,n) in enumerate([(0,d),(1.53,c),(3.0,a+12),(4.52,b+12),(6.08,c),(7.54,d)]):
                    if i in (0,2,4,7) and j in (2,4,5):continue
                    self.note("wood",base+step*.46,n,.286 if j==0 else .19,1.12,-.4 if j%2==0 else .4)
                if i==7:continue
                for count in (0,3.5,5.51):
                    self.tap(base+count*.46,"thump",.32)
                for count in (2,6):
                    self.tap(base+count*.46+.017,"rim",.19,-.22)
                for j in range(8):
                    self.tap(base+(j+.53)*.46,"sand",.047 if j%2 else .025,.32)
        if self.track==4:
            # Sparse felt piano; the clock takes the place of a drum part.
            for t,root,notes in [(0,39,[55,58,62,65]),(5.23,44,[55,58,60,63]),(10.5,41,[56,60,63,67]),
                                  (15.44,46,[53,58,60,65]),(21.19,44,[55,58,60,63]),(26.39,39,[55,58,62,65])]:
                self.chord("pad",t-.43,[root]+notes[-3:],.071,6.1)
                self.chord("felt",t+.06,[root,root+7],.216,4.45,.081)
                self.chord("felt",t+.35,notes[:3],.125,4.61,.062)
                self.phrase("felt",t,[(.67,notes[3]+7,.118),(1.94,notes[1]+12,.124),
                                (2.87,notes[0]+12,.13),(4.36,notes[2],.085)],3.3)
            self.note("felt",26.55,75,.18,3.34)
        if self.track==5:
            # Slow, filtered pulses and high glass partials in the cutaway.
            for i,(root,chord) in enumerate([(37,[56,61,63,68]),(42,[54,58,61,65]),(39,[54,58,61,65]),
                                             (44,[56,60,63,70]),(46,[53,56,61,65]),(37,[56,61,63,68])]):
                base=[0,4.22,9.43,14.61,21,26.21][i]
                self.note("bass",base,root,.44,2.45,0)
                self.chord("pad",base-.6,[root]+chord,.104,6.7,.05)
                self.chord("glass",base+.01,chord[-2:],.083,3.22,.13)
                notes=chord if i%2 else list(reversed(chord))
                for j,m in enumerate(notes):
                    self.note("drop",base+.012+j*.732,m+12,.133-j*.016,.96,(-1)**j*.51)
                if i in (1,2,3):
                    self.note("bass",base+2.64,root+7,.19,1.86,.03)
                    self.tap(base+2.64,"soft",.12)
            self.note("glass",26.57,73,.174,4.28)

    def mix(self):
        self.sea()
        self.arrange()
        music=self.music
        # Slightly different early reflections in each ear, plus a short
        # band-limited diffuse tail. Keep the surf spatially independent.
        for ch in range(2):
            t=T[:int(SR*2.7)]
            imp=self.noise(len(t),143,5500)*np.exp(-t*(3.74 if self.track!=2 else 2.64))*smooth(t,.019,.096)
            imp/=np.linalg.norm(imp)
            gain=.21 if self.track!=2 else .32
            tail=fftconvolve(self.music[:,ch],imp)[:N]*gain
            for dt,lvl in [(.041,.122),(.084,.099),(.287,.149),(.619,.078)]:
                shift=int(SR*(dt+.004*ch))
                tail[shift:]+=music[:-shift,1-ch]*lvl
            music[:,ch]+=tail
        m=band(music+self.percussion,34,13600)
        water=band(self.ocean,42,12800)
        v=[.84,.68,.94,.84,.83][self.track-1]
        z=m/rms(m)*v+water/rms(water)*.69
        z*=np.sqrt(smooth(T,.0,.135)*(1-smooth(T,28.44,30)))[:,None]
        # Gentle saturation for a phone mix. Final LUFS and true peak are
        # measured from the PCM master in finish.py, then again after AAC.
        result=np.tanh(.235*z/rms(z))*.86
        return result


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("work",type=Path)
    parser.add_argument("--select",default="01,02,03,04,05")
    args=parser.parse_args()
    args.work.mkdir(exist_ok=True,parents=True)
    for num in args.select.split(","):
        track=Score(int(num)).mix()
        assert track.shape==(N,2) and np.isfinite(track).all()
        with wave.open(str(args.work/(num+".wav")),"wb") as w:
            w.setparams((2,2,SR,N,"NONE","not compressed"))
            w.writeframes((track*32767).astype("<i2").tobytes())
        print(num,"rms",round(rms(track),4),"peak",round(np.max(abs(track)),4),flush=True)
