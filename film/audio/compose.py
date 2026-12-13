#!/usr/bin/env python3
"""EIGHT BELOW — Octo-Arms score and sound design, 120 BPM.
No samples, plugins or network. Run python compose.py beside this file.
Change individual cue calls below or use --stems for aligned premaster tracks.
"""
from pathlib import Path
import argparse
import numpy as np
from scipy import signal as sig
from scipy.ndimage import maximum_filter1d, uniform_filter1d
from scipy.io.wavfile import write

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--stems', action='store_true', help='write stereo float premaster buses')
parser.add_argument('--gain', type=float, default=0, help='additional dB before the safety limiter')
flags = parser.parse_args()
ROOT = Path(__file__).resolve().parent
SR = 48000
N = 150 * SR
TAU = 2*np.pi
rng = np.random.default_rng(36862)

# Most instruments are built one note at a time. Internal phase math is in cycles.
def clock(duration): return np.arange(int(round(duration*SR)), dtype=float) / SR
def tone(phase): return np.sin(TAU*phase)
def hz(midi): return 440 * 2**((midi-69)/12)
def db(level): return 10**(level/20)
def white(t): return rng.standard_normal(len(t))
def filt(x, freq, kind='lowpass', order=2):
    return sig.sosfilt(sig.butter(order, freq, fs=SR, btype=kind, output='sos'), x, axis=0)
def level(x): return x/max(.0000001, np.sqrt(np.mean(x*x)))
def ramp(t): return .5-.5*np.cos(np.pi*np.clip(t,0,1))
def env(t, a=.004, r=.04):
    return ramp(t/a) * ramp((t[-1]-t)/r)

def bus(): return np.zeros((N,2), dtype=np.float32)
beds, notes, low, drums, detail, longsend, shortsend, tape = [bus() for _ in range(8)]
kickevents = []

def put(start, y, gain, pan=0, bus=notes, hall=0, room=0, echo=0):
    """Render one mono voice with equal-power pan and three post-fader sends."""
    i = round(SR*start)
    if i >= N or i+len(y) <= 0: return
    if i < 0: y=y[-i:]; i=0
    y = y[:N-i]
    pan = np.clip(pan,-1,1)
    outs = ((bus,1), (longsend,hall), (shortsend,room), (tape,echo))
    for ch, balance in enumerate((np.sqrt(1-pan),np.sqrt(1+pan))):
        v = np.asarray(y*(gain*balance),dtype=np.float32)
        for dest, send in outs:
            if send: dest[i:i+len(v), ch] += v * send

def pad(start, dur, chord, amp, a=.65, r=.85, bloom=.36):
    """Two independent oscillator banks per pitch, breathing into the long tail."""
    t=clock(dur)
    e=env(t,a,r)
    for j,n in enumerate(chord):
        f=hz(n)
        wobble=rng.random()
        drift=rng.uniform(.19,.38)
        fc=f + rng.uniform(-.17,.17)
        for k in (-1,1):
            phase=fc*t*(1+k*.0019) + .037*tone(drift*t+wobble) + rng.random()
            opening=.46+.28*tone(drift*.63*t+wobble+.13) + .22*tone(.10*t+wobble)
            y=tone(phase)+(.34+.22*opening)*tone(2*phase+.11)
            y+=opening*(.24*tone(3*phase+.17)+.08*tone(4*phase+.21)+.055*tone(6*phase+.4))
            balance=(.64+.34*tone(.18*t+wobble+k*.09))
            put(start,e*balance*y,amp*(.92-j*.065),k*(.24+.08*j),beds,hall=bloom)

def key(start,n,vol=.12,d=.95,p=0,bright=.55,hall=.32,echo=.24,reverse=False):
    """Felted electric piano with a quiet click and a nonharmonic tine."""
    t=clock(d*2.53+.09)
    f=hz(n)
    ph=f*t+.02*(1-np.exp(-95*t))+.005*tone(4.7*t)
    ph+=.013*bright*tone(2.004*ph)*np.exp(-9*t/d)
    m=np.exp(-2.55*t/d)
    y=m*(tone(ph) + .18*tone(.9986*ph+.11))
    y+=(m**1.75)*(.12+.36*bright)*tone(2.0015*ph+.02)
    y+=(m**2.9)*bright*(.32*tone(3.003*ph)+.125*tone(4.011*ph)+.09*tone(5.25*ph))
    y+=.033*bright*level(filt(white(t),[700,3300],'bandpass'))*np.exp(-81*t)
    y*=env(t,.0031+.0014*(1-bright),.06)
    if reverse: y=y[::-1];start-=len(t)/SR
    put(start,y,vol,p,notes,hall,.15,echo)

def ping(start,n,vol=.15,d=1.55,p=0,echo=.45):
    """Glass over a hydrophone, slightly bending up and then settling."""
    t=clock(d*2.15)
    f=hz(n)
    ph=f*t-.063*(1-np.exp(-64*t))+.012*tone(4.6*t)
    y=tone(ph) + .25*tone(1.002*ph+.15)
    y+=np.exp(-14*t)*(.21*tone(ph*2.71)+.16*tone(ph*4.02))
    y*=np.exp(-2.8*t/d)*env(t,.005,.12)
    put(start,y,vol,p,notes,.72,.14,echo)

def pluck(start,n,vol=.098,p=0,decay=.29,bright=.84,echo=.24):
    t=clock(decay*2+.03)
    ph=hz(n)*t+.04*(1-np.exp(-130*t))
    m=np.exp(-3.1*t/decay)
    y=tone(ph)*m
    y+=bright*m**1.8*(.52*tone(ph*2)+.33*tone(ph*3)+.20*tone(ph*4))
    y+=bright*m**3.4*(.16*tone(ph*5)+.08*tone(ph*7))
    y=np.tanh(y*1.75)*env(t,.0026,.036)
    put(start,y,vol,p,notes,.16,.21,echo)

def sub(start,n,d,vol=.22,depth=.45,slide=0,attack=.012):
    """Mono bass, with audible harmonics for small speakers."""
    t=clock(d)
    ph=hz(n)*t+.02*(1-np.exp(-120*t))
    ph+=slide*.068*hz(n)*(1-np.exp(-t/.068))
    opening=depth*(.4+.60*np.exp(-8*t))
    y=tone(ph)+opening*(.75*tone(2*ph)+.5*tone(3*ph)+.25*tone(4*ph)+.18*tone(5*ph))
    y=np.tanh(y*1.3)*(.85+.15*np.exp(-4*t))*env(t,attack,min(.098,d*.35))
    put(start,y,vol,0,low,hall=.018)

def bowed(start,d,n,vol=.07,p=0):
    """Cello-like string underpinning for the transitions and chord changes."""
    t=clock(d)
    y=np.zeros(len(t))
    ph=hz(n)*t+.011*tone(4.7*t+.47)+.025*tone(.7*t)
    for i in range(1,10):
        y+=tone(ph*i+.003*i*tone(.6*i*t)+rng.random())/i**1.32
    y+=.09*level(filt(white(t),[350,1350],'bandpass'))
    put(start,env(t,.52,.65)*y,vol,p,beds,.36)

def kick(start,v=1,soft=False):
    t=clock(.54)
    ph=48*t+2.50*(1-np.exp(-39*t))+.62*(1-np.exp(-265*t))
    y=tone(ph)*np.exp(-10.7*t)+.21*tone(2.01*ph)*np.exp(-25*t)
    attack=level(filt(white(t),[1900,6200],'bandpass'))
    y+=attack*(.045 if soft else .115)*np.exp(-270*t)
    y=env(t,.00055,.07)*np.tanh(y*1.65)
    put(start,y,.42*v,0,drums,room=.058)
    kickevents.append((start,min(1,v)))

def snap(start,v=1,p=0):
    """Laid-back woody snare and double palm, varied per hit."""
    t=clock(.33)
    f=rng.uniform(172,178)
    body=tone(f*t+.58*(1-np.exp(-65*t)))*np.exp(-23*t)
    y=body+.44*tone(341*t+.12)*np.exp(-42*t)
    y+=.16*tone(493*t+.16)*np.exp(-55*t)
    body=env(t,.0012,.033)*y
    w=level(filt(white(t),[790,7300],'bandpass'))
    a=np.maximum(0,t-.013);b=np.maximum(0,t-.023)
    hand=(.41*np.exp(-138*t)+.45*ramp(a/.0008)*np.exp(-213*a)+.38*ramp(b/.001)*np.exp(-24*b))
    put(start,body+env(t,.0007,.038)*w*hand,.178*v,p,drums,.071,.34)
    put(start+.0064,env(t,.001,.02)*w[::-1]*np.exp(-44*t),.052*v,p-.23,drums,.108,.19)

def shaker(start,v=1,p=.35,d=.062):
    t=clock(d*2)
    w=level(filt(white(t),[5300,11300],'bandpass'))
    w+=.32*level(filt(white(t),[1220,7100],'bandpass'))
    put(start,w*env(t,.002,.02)*np.exp(-2.7*t/d),.046*v,p,drums,.038,.153)

def chip(start,v=.65,p=.05,h=1,ui=False):
    """Short resonant wooden or ceramic key switch, with felt bottom-out."""
    t=clock(.109)
    ph=h*t
    y=.87*tone(ph*396)*np.exp(-71*t)+.51*tone(ph*714)*np.exp(-94*t)
    y+=.42*tone(ph*1374+.13)*np.exp(-114*t)+.33*tone(ph*2419)*np.exp(-185*t)
    y+=.60*level(filt(white(t),[850,5800],'bandpass'))*np.exp(-310*t)
    y*=env(t,.00058,.011)
    put(start,y,v*.126,p,detail if ui else drums,.071,.25)

def switch(s,v=.9,p=.05):
    chip(s,.88*v,p,.75,True);chip(s+.048,.45*v,p+.09,1.32,True)

def trace(start,length,count,v=.5,p=-.25,up=True):
    for i in range(count):
        q=i/max(count-1,1)
        s=start+length*(1-(1-q)**1.4)+rng.uniform(-.009,.009)
        chip(s,v*(.76+.21*tone(.75*q)),p+q*.29,(.77+.77*(q if up else 1-q)),True)

def wind(start,d,v,p=0,a=.45,band=(160,1200),bus=detail):
    """Broad filtered pressure sweep with soft attack and decay."""
    t=clock(d)
    w=level(filt(white(t),band,'bandpass'))
    y=w*env(t,d*a,d*(1-a))
    put(start,y,v,p,bus,.17)

def sweep(end,d=1.35,v=1,rev=False):
    """Stereophonic rising or falling wash. Peak is aligned to end."""
    for k in (-1,1):
        for j,(band,volume,dur) in enumerate([
            ((75,310),.038,1.52), ((270,980),.022,1.12), ((870,3500),.014,.76), ((3800,9300),.009,.49)
        ]):
            length=dur*d*(1+.048*k)
            wind(end-.06*length if rev else end-.94*length,length,v*volume,k*(.12+.19*j),.06 if rev else .94,band)
    t=clock(d*.92)
    y=env(t,.87*d,.05*d)*tone(94*t+144*t*t/d+.006*tone(13*t))
    put(end-.04*d if rev else end-.88*d,y[::-1] if rev else y,.019*v,-.13,detail,.32)

def boom(s,v=1,n=38):
    t=clock(2.85)
    ph=hz(n-12)*t+.14*(1-np.exp(-122*t))+1.15*(1-np.exp(-15*t))
    y=tone(ph)+.34*tone(2*ph)+.20*tone(3*ph)*np.exp(-3.1*t)
    y+=.47*level(filt(white(t),[65,280],'bandpass'))*np.exp(-5*t)
    put(s,env(t,.004,.46)*np.exp(-2.13*t)*y,.253*v,0,detail,.22)
    sweep(s,.79,.76*v,True)

def sonar(s,v=1,transpose=0,times=(0,.375,.75,1.25),last=77):
    """The identity: D5 down to A4, then E5 up a semitone to F5."""
    for t,n,pan,g in zip(times,(74,69,76,last),(-.18,.14,.23,-.1),(1,.71,.81,.92)):
        ping(s+t,n+transpose,.123*v*g,1.05 if t!=times[-1] else 1.92,pan,.31)

# CHART. MIDI notes, seconds, A4=440 Hz. Bass / pad voicing / moving line.
chart={
 'D':(26,[50,57,60,64,65],[62,69,76,77,81,84]),
 'B':(34,[53,57,60,62,65],[62,69,72,77,81,84]),
 'C':(36,[55,60,62,64,69],[64,67,72,74,79,81]),
 'G':(31,[50,55,58,65,69],[62,67,70,74,77,81]),
 'F':(29,[53,57,60,64,67],[60,69,72,76,79,81]),
 'A':(33,[53,55,60,64,69],[60,67,69,72,76,79]),
 'S':(33,[52,57,62,64,67],[62,69,74,76,79,81]),
 'E':(28,[52,55,59,62,67],[62,67,71,74,76,79]),
 'T':(26,[50,57,62,64,69],[62,69,74,76,81,86]),
}

def horizon(start,schedule,v=1):
    for i,(offset,letter,dur) in enumerate(schedule):
        n,ch,seq=chart[letter]
        a=min(.73,dur*.26)
        pad(start+offset-.18,dur+.61,ch,.039*v,a,.62)
        if dur>=2:
            bowed(start+offset-.15,dur+.38,n+12,.045*v,(-1)**i*.20)
def lead(start,phrase,vol=1,bright=.68):
    for j,(offset,n,len_,v) in enumerate(phrase):
        key(start+offset,n,.119*vol*v,len_,.19*tone(.197*j+.18),bright,.33,.29)

def stream(s,letter,index,v=1,full=False):
    """A muted harmonic stream in 3+3+2, with different answering notes."""
    root,chord,mel=chart[letter]
    patterns=[
      [(0,0),(.252,2),(.377,1),(.753,3),(1.01,1),(1.374,4),(1.625,2)],
      [(0,1),(.375,2),(.625,1),(.75,4),(1.12,3),(1.25,1),(1.63,2),(1.874,0)],
      [(0,0),(.127,1),(.38,2),(.626,4),(.754,3),(1.13,2),(1.5,1),(1.753,0)],
      [(0,0),(.25,1),(.372,3),(.756,2),(1.128,1),(1.498,0),(1.756,1)],
    ]
    pat=patterns[index%4]
    if full: pat=sorted(pat+[(.877,0),(1.752 if index%4==1 else 1.877,4)])
    for k,(t,j) in enumerate(pat):
        accent=1 if k in (0,3) else rng.uniform(.46,.79)
        pluck(s+t+rng.uniform(0,.004),mel[j]-12,.104*v*accent,.46*tone(k*.285+index*.08),.36 if k==0 else .24,.95,.31)
        if full and k%3==1: pluck(s+t+.011,mel[j],.059*v*accent,-.48*tone(k*.285+index*.08),.23,.72,.14)

def beat(s,ix,letter,v=1,drop=False):
    kick(s,v)
    if ix%4!=3: kick(s+.754,.66*v)
    if ix%2: kick(s+1.252,.75*v)
    else: kick(s+1.38,.77*v)
    if drop: kick(s+.50,.65*v);kick(s+1,.60*v)
    snap(s+1.008,v*.94,-.042)
    chip(s+.504,.64*v,.22,.82); chip(s+1.506,.72*v,-.28,1.14)
    for k in range(8):
        shaker(s+k*.25+rng.uniform(.001,.008),v*(.36 if k%2==0 else .77),(-1)**ix*(.24+.09*tone(k*.32)),.095 if k==5 else .048)
    for j in [.386,1.625,1.88][:2+ix%2]: shaker(s+j,.45*v,-.44,.043)
    if ix%3==2: chip(s+1.746,.47*v,.35,1.38);snap(s+1.88,.31*v,.35)
    root=chart[letter][0]
    sub(s+.018,root,.71,v*.22,.63,.08)
    sub(s+.761,root,.47,v*.175,.73)
    sub(s+1.26,root+12,.15,v*.124,.84)
    sub(s+1.41,root,.57,v*.192,.65)

def quietbeat(s,ix,letter,v=.70,energy=1):
    """Half-time pocket behind screen text."""
    root=chart[letter][0]
    kick(s,.76*v,True)
    sub(s+.015,root,.90,v*.181,.47,.028)
    if energy>.67:
        t=[1.39,1.25,.762,1.26][ix%4]
        kick(s+t,v*.56,True)
        sub(s+t+.01,root,min(.61,1.975-t),v*.157,.54)
    else:
        sub(s+1.07,root,.61,v*.103,.34)
    if ix%3!=2: chip(s+.51,.54*v,.18,.91)
    chip(s+1.006,.82*v,-.15,1.08)
    if energy>.65: snap(s+1.018,.55*v,-.04)
    if ix%2==1: chip(s+1.765,.41*v,.31,.85)
    for k in range(4):
        shaker(s+.261+k*.5+rng.uniform(0,.006),v*energy*(.73 if k%2==0 else .46),.30*(-1)**ix,.071 if k==2 else .05)
        if energy>.87 and (k+ix)%3==1: shaker(s+.391+k*.5,v*.46,-.30,.043)

def sparks(start,d,count,v=.5):
    # Moving, pitched granules, ending in a narrowing stereo field.
    for i in range(count):
        q=(i+.25)/count
        t=start+(1-(1-q)**1.36)*d+rng.uniform(-.018,.018)
        n=rng.choice([62,65,69,72,74,76,77,81,84,86])
        p=rng.uniform(-.96,.96)*(1-q*.65)
        pluck(t,n,.053*v*(.71+.53*q),p,rng.uniform(.047,.115),.51,.18)
        if i%3==0: chip(t+.033,v*.33,-p,rng.uniform(1,2))

def walk(start,letters,level_,energy,texture):
    for ix,letter in enumerate(letters):
        s=start+ix*2
        quietbeat(s,ix,letter,level_,energy)
        n,ch,seq=chart[letter]
        if texture=='rotor':
            for j,o in enumerate([.015,.38,.758,1.262,1.628]):
                pluck(s+o,seq[(ix+j)%4]-12,.068*level_,.37*tone(j*.316),.22,.54,.29)
        elif texture=='drops':
            for j,o in enumerate([.12,.751,1.386]):
                if (ix,j) in [(2,2),(3,0),(5,1)]:continue
                idx=[0,2,1,3,1,4,2,1,3,2][ix+j]
                key(s+o,seq[idx],.091*level_,.68,.37*tone(j*.344),.31,.48,.22)
        elif texture=='turn':
            stream(s,letter,ix,.60*level_)
        elif texture=='pulse':
            pluck(s+.004,seq[0]-12,.113*level_,.11,.41,.28,.21)
            pluck(s+.753,seq[1]-12,.084*level_,-.14,.31,.38,.14)
        if ix%3==0:
            wind(s+.45,1.52,.012*level_,(-1)**ix*.62,.54,(530,2500))

print('01 / Sounding',flush=True)
# 00:00–00:10. A question in an empty ocean. The identity's four notes
# first appear with very large gaps, almost unrelated to each other.
for k in range(6):
    wind(-.43+k*1.63,3.7,.016 if k%2 else .022,(-1)**k*.47,.47,(60+k*12,360+k*23),beds)
    wind(k*1.63,2.74,.005,(-1)**(k+1)*.54,.4,(400,1630),beds)
bowed(-.24,8.40,38,.091)
pad(-.49,7.37,[50,57,64,69],.032,1.28,2.1)
sub(-.15,4.44,26,.091,.41,0,.75)
boom(.08,.42)
ping(.466,74,.147,1.6,-.19,.57)
ping(2.545,69,.108,1.48,.31,.46)
wind(2.88,1.42,.017,-.37,.62)
chip(3.965,.65,-.1,.59,True)
ping(4.77,76,.126,1.47,.08,.54)
sweep(6.26,1.20,.41)
ping(6.274,77,.126,1.96,-.24,.49)
pad(5.73,4.88,[46,53,60,62,69],.046,.73,.97)
sub(6.12,3.41,34,.125,.37,0,.17)
key(7.591,62,.109,1.39,.24,.27,.49)
switch(8.14,.61,-.42)
key(9.88,69,.095,.71,.25,.19,.31,.16,True)
sweep(10,.98,.79)

# 00:10–00:20. Irregular droplets coalesce into a clock.
print('02 / Coalescence',flush=True)
horizon(10,[(0,'D',3.95),(4,'G',2),(6,'B',2),(8,'S',1.64)],1.12)
boom(10,.67)
sparks(10.43,4.86,24,.69)
sparks(14.45,4.92,45,.85)
for i,(t,root) in enumerate([(10,26),(12,26),(14,31),(16,34),(18,33)]):
    sub(t,root,1.88 if i<4 else 1.44,.147+i*.012,.47,.04,.04)
    kick(t,.45+.09*i,True)
    if i>0: kick(t+.759,.40+.048*i,True)
    for j in range(4):
        if i==4 and j>=3: break
        shaker(t+.25+j*.5,.32+.11*i,(-1)**j*.49,.061)
    if i in [2,3]: snap(t+1.009,.53+.08*i)
    if i in [1,2,3]:stream(t,'DGB'[i-1],i,.39+.11*i)
    if i==4:
        for j in range(7):
            chip(t+1.01-.011*(7-j)**2,.35+j*.082,-.31+.09*j, .8+.11*j)
lead(10,[(0,62,1.15,1.1),(.75,69,.59,.78),(1.5,72,.78,.84),(2.27,76,1.08,.9),
         (3,77,1,.88),(4,70,.72,.8),(4.75,74,1.1,.84),(6,69,.67,1.02),
         (6.75,72,.73,.74),(7.5,77,.58,.77),(8,76,.74,.97)])
sweep(16,.89,.51)
key(19.585,81,.102,.78,.04,.48,.40,.1,True)
sweep(19.56,1.38,1.26)
switch(19.59,.96,-.12)

# 00:20–00:25. Name reveal and first complete statement.
print('03 / Title + links',flush=True)
boom(20,1.07)
sonar(20,1.35)
horizon(20,[(0,'D',3),(3,'B',2)],1.32)
kick(20,.97);sub(20.08,26,2.74,.221,.51)
bowed(20.27,3,57,.091,.23)
key(20.012,50,.148,2.07,-.22,.62,.61)
key(20.032,57,.126,2.31,.24,.61,.61)
key(21.87,69,.114,1.52,-.21,.31,.69)
sparks(22.25,1.47,11,.71)
sweep(23,.67,.64)
kick(23,.72);sub(23,34,1.70,.198,.51)
lead(23,[(0,65,1.05,.93),(.51,69,.79,.83),(.75,72,.64,.68),(1.25,74,.74,1)])
trace(24.02,.62,6,.78,-.32);sweep(25,1.1,.91)

# 00:25–00:40. Elastic groove with a three-pulse push against the beat.
horizon(25,[(0,'D',2),(2,'B',2),(4,'F',2),(6,'C',2),(8,'G',2),(10,'B',2),(12,'D',2),(14,'S',.76)],1.12)
for i,L in enumerate('DBFCGBD'):
    beat(25+i*2,i,L,.93+.045*(i%2))
    stream(25+i*2,L,i,.95)
lead(25,[(0,74,.84,1.06),(.375,69,.56,.69),(.75,76,.74,.97),(1.25,77,.97,1.14),
         (2.5,74,.57,.82),(3.255,72,.64,.76),(3.755,69,1.03,.96),
         (4.515,67,.45,.74),(5.25,69,.74,.83),(6,72,1.29,1.02),(7.38,67,.81,.77),
         (8,70,.84,.92),(8.38,65,.58,.66),(8.75,72,.62,.90),(9.25,74,1.08,1.03),
         (10.25,77,.84,.79),(11,81,1.1,.84),(12,76,.57,.83),(12.375,74,.65,.89),
         (13.25,69,.48,.91),(13.63,72,.51,.91),(14,76,.57,.95)],1.08,.83)
sweep(29,.75,.56,True);trace(30.54,.38,4,.55,.05)
sweep(33,1.05,.76);boom(33,.41,43)
sweep(37,.83,.63,True)
kick(39,.83);sub(39.04,33,.67,.193,.69);trace(39,.67,11,.79,-.21)
sweep(39.91,.71,.88);switch(39.93,1.29,.05)


# 00:40–00:45. Freeze. Three increasingly close, two-part heartbeats.
print('04 / Decision',flush=True)
wind(39.98,4.59,.018,.10,.51,(95,470),beds)
for s in (40.51,41.85,43.01):
    kick(s,.47,True); kick(s+.204,.29,True)
    chip(s+.004,.51,-.12,.57,True)
    chip(s+.207,.35,.07,.64,True)
ping(40.21,69,.074,1.5,.12,.28)
ping(42.48,76,.087,1.33,-.11,.18)
sweep(44.74,.95,.81);switch(44.772,1.4)
key(44.72,69,.071,.62,-.19,.3,.48,.07,True)

# 00:45–00:55. Permission and lift. The same figure over its relative major.
print('05 / Green light',flush=True)
boom(45,.91,46)
horizon(45,[(0,'B',2),(2,'C',2),(4,'D',2),(6,'A',2),(8,'B',2)],1.32)
for i,L in enumerate('BCDAB'):
    beat(45+i*2,i,L,1.02,True)
    stream(45+i*2,L,i+2,1.09,True)
sonar(45,1.16)
lead(45,[(0,62,.91,1),(.375,57,.58,.78),(.75,64,.73,1),(1.25,65,.91,1.08),
         (2.01,79,.56,.93),(2.5,76,.47,.89),(2.876,74,.63,.91),(3.25,72,.61,.84),
         (4,74,.83,1.11),(4.38,69,.59,.81),(4.75,76,.77,.91),(5.25,77,1.25,1),
         (6,81,.71,.97),(6.76,79,.69,.93),(7.26,76,.56,.79),
         (8,74,.71,1),(8.5,72,.74,.91),(9.01,69,1.17,.98)],1.07,.79)
sweep(49,.88,.77);boom(49,.44)
sparks(51.61,2.16,24,.83);sweep(55,1.17,1.02)
# 00:55–01:00. Resolve the launch into a low-key groove.
horizon(55,[(0,'F',2.5),(2.5,'C',2.23)],1.24)
boom(55,.65,41);kick(55,.74);sub(55.03,29,2.17,.198,.51)
lead(55,[(0,69,1.81,.94),(.025,72,1.87,.88),(.053,77,1.58,.79),(1.52,67,.91,.78),
          (2.50,64,1.21,.93),(3.27,62,1.03,.77)])
sub(57.52,36,1.58,.136,.36)
chip(57.53,.68,.04,.72,True)
trace(58.73,.52,5,.43,-.36,False)
sweep(59.86,.78,.49);switch(59.916,.88,-.14)

# 01:00–01:15. Local setup. Detailed, quiet rhythm rather than a second trailer.
print('06 / Local',flush=True)
horizon(60,[(0,'D',4),(4,'B',4),(8,'F',4),(12,'C',2.96)],.84)
walk(60,'DDBBFFC',.86,.76,'rotor')
ping(60,62,.103,1.73,.11,.26)
lead(60,[(.025,57,1.56,.87),(1.26,64,.78,.68),(1.75,65,1.11,.75),
          (4,62,1.28,.91),(5.27,60,.93,.73),(6.025,57,1.03,.77),
          (8,65,1.24,.91),(9.75,69,1.03,.72),(11.02,67,.82,.81),
          (12.1,64,1.32,.89),(13.51,62,1.1,.82)],.86,.39)
trace(61.55,.69,6,.67,-.22)
switch(64.96,.94);sweep(65,.53,.28,True)
trace(68.36,.73,8,.64,.16,False)
switch(70.006,.96,-.13);pluck(70.125,76,.084,.17,.32,.49)
sweep(74.85,.81,.47);switch(74.92,.86,-.03)

# 01:15–01:30. Retrieval. Echoes connect separate notes across the stereo field.
print('07 / Linked memories',flush=True)
horizon(75,[(0,'G',4),(4,'B',4),(8,'D',4),(12,'C',2.95)],.90)
walk(75,'GGBBDDC',.85,.95,'drops')
sub(89.04,36,.67,.102,.42)
boom(75,.35,43)
for i,(o,n,p) in enumerate([(0,62,-.32),(.375,65,.14),(.75,69,.31),(1.25,70,-.08),
                             (4.01,74,-.28),(4.5,69,.32),(5.26,72,-.16),(6.03,77,.18),
                             (8,74,-.31),(8.375,69,.14),(8.75,76,.43),(9.25,77,-.11),
                             (12,76,.25),(12.75,72,-.28),(13.51,67,.15)]):
    ping(75+o,n,.078 if i%4 else .097,1.12,p,.33)
sparks(76.88,1.48,9,.53);sweep(80,.59,.55,True)
switch(80.22,.97,-.12);trace(82.515,.41,5,.55,.13)
sweep(85,.69,.47);switch(85.01,.81,.16)
sparks(87.09,1.84,14,.51);sweep(89.87,.87,.59)

# 01:30–01:45. Recipe. Tactile step sequencing.
print('08 / Recipe',flush=True)
horizon(90,[(0,'F',4),(4,'A',4),(8,'B',4),(12,'S',2.97)],.93)
walk(90,'FFAABBS',.91,.92,'turn')
lead(90,[(0,72,1.45,.91),(.76,69,.81,.72),(1.52,67,.92,.69),(3.26,65,.92,.68),
          (4.02,64,1.43,.96),(5.38,67,.93,.71),(6.27,69,.78,.77),
          (8,62,1.23,1.03),(9.25,65,1.06,.86),(10,69,.71,.89),(11.51,72,.93,.78),
          (12,69,1.54,.96),(13.51,64,.78,.88)],.95,.49)
switch(90,1.1);sweep(90,.62,.34,True)
for i,s in enumerate([92.51,95,97.5,100]):
    switch(s,.88,-.29+.19*i)
    pluck(s+.08,[65,67,69,74][i],.091,-.15+.11*i,.29,.58,.23)
trace(101.73,.62,7,.58,-.36);sweep(104.78,.83,.5)
switch(104.86,1.2)

# 01:45–02:00. Review. Strip away the beat and leave room to inspect.
print('09 / Review',flush=True)
horizon(105,[(0,'D',4),(4,'G',4),(8,'B',3),(11,'S',2.44)],.82)
walk(105,'DDGGB',.73,.62,'pulse')
lead(105,[(0,62,1.89,1.02),(.763,57,.93,.74),(1.5,64,1.34,.93),(2.51,65,1.57,.89),
          (4.25,62,1.32,.84),(5.505,58,1.42,.95),(7,65,1,.72),
          (8,69,1.34,.83),(9.254,65,.94,.70),(10,62,1.43,.92),
          (11.03,64,1.47,.92),(12.53,69,1.30,.89)],.89,.27)
trace(106.73,.50,6,.55,.06);switch(110,.88,-.15)
ping(110.14,74,.069,.65,-.1,.22)
sweep(114.96,.55,.32);switch(115,.82,-.08)
for s,n in [(115,34),(116.018,33),(117.252,33),(118.26,33)]:
    kick(s,.45,True);sub(s+.019,n,.56,.129,.45)
    chip(s+.022,.39,-.18,.79,True);kick(s+.22,.205,True)
wind(117.43,1.63,.012,.36,.47,(245,840),beds)
sweep(118.97,.73,.53);switch(119.70,1.21)

# 02:00–02:15. Approval and result. Syncopated reprise, warmer and lighter.
print('10 / Result',flush=True)
horizon(120,[(0,'B',4),(4,'C',4),(8,'D',4),(12,'A',3)],1.05)
walk(120,'BBCCDDA',1.01,1.05,'turn')
boom(120,.64,46);sonar(120,1.01)
lead(120,[(0,62,1.25,.98),(.375,57,.72,.76),(.75,64,.78,.89),(1.25,65,.87,.92),
          (2.26,69,.57,.69),(3.27,72,.76,.78),(4,76,1.04,.94),(4.76,72,.74,.76),
          (5.51,67,.93,.80),(6.75,69,.83,.81),(7.25,72,.83,.82),(8,74,1.03,1.01),
          (8.38,69,.64,.74),(8.75,76,.8,.84),(9.25,77,1.23,.94),
          (10.5,74,.84,.81),(11.25,69,.61,.74),(12,72,.99,.90),(13,67,.92,.82),
          (13.75,64,1.05,.78)],.97,.64)
sparks(121.25,1.22,10,.70)
switch(124.97,.99,-.08);sweep(125,.75,.43,True)
trace(127.36,.40,5,.46,.2,False);switch(130,.93,.12)
ping(130.12,74,.087,1.17,.14,.22);ping(130.368,81,.071,.91,-.25,.23)
sweep(134.92,1.06,.77);key(134.86,69,.072,.74,.28,.34,.43,.16,True)

# 02:15–02:25. Human impact. An open string choir and a few final heartbeats.
print('11 / Reach',flush=True)
horizon(135,[(0,'G',2),(2,'B',2),(4,'F',2),(6,'C',2),(8,'B',1.85)],1.24)
boom(135,.49,43)
for ix,L in enumerate('GBFCB'):
    s=135+ix*2;root,ch,seq=chart[L]
    kick(s,[.71,.61,.56,.53,.42][ix],True)
    sub(s+.054,root,1.71,.186-ix*.011,.45,.035,.068)
    bowed(s-.18,2.46,seq[0],.068-ix*.004,.13*(-1)**ix)
    if ix<3:
        shaker(s+.76,.53,-.13,.17);chip(s+1.01,.48,.17,.71)
        pluck(s+1.251,seq[1]-12,.078,-.11,.49,.39,.21)
lead(135,[(0,70,1.11,.81),(.51,69,.75,.74),(1.26,65,1.21,.82),
          (2.01,62,1.29,.93),(3.25,60,1.18,.79),(4,65,.93,.9),
          (4.75,69,.93,.72),(5.254,72,.87,.74),(6,76,1.11,.83),
          (7.26,72,.77,.71),(8,74,1.37,.90),(8.76,69,.86,.71)],1,.47)
wind(138.29,1.84,.010,.44,.44,(560,2250))
sweep(144.87,1.16,.61)
# 02:25–02:30. Resolved, with a long unforced reverb decay under the wordmark.
print('12 / Identity',flush=True)
boom(145,.67)
sonar(145,1.07)
pad(144.96,4.25,[50,57,62,65,69],.043,.43,2.5)
bowed(144.77,3.98,38,.069,-.14)
sub(145.05,26,2.2,.156,.42,.036,.078)
key(145,50,.149,2.28,-.08,.48,.54)
key(145.03,57,.091,1.95,.16,.44,.52)
key(146.25,62,.117,1.51,.03,.39,.63)
wind(145.52,3.22,.010,-.15,.36,(135,620),beds)


# MIX STAGE
print('13 / Spaces',flush=True)
def space(source,duration,predelay,damping):
    """Stereo room. Early taps followed by a different diffuse tail in each ear."""
    t=clock(duration)
    for i in range(2):
        tail=filt(white(t),[165,damping],'bandpass')
        tail*=ramp((t-predelay)/.035)*np.exp(-6.91*t/duration)
        tail*=.68/np.linalg.norm(tail)
        for when,strength in ((.003,.14),(.009,-.12),(.015,.106),(.021,.095),(.034,-.09)):
            tail[round((predelay+when*rng.uniform(.90,1.10))*SR)]+=strength
        mono=.78*source[:,i]+.22*source[:,1-i]
        yield i,sig.oaconvolve(mono,tail.astype(np.float32))[:N]

fx=bus()
for i in range(2):
    delayed=filt(tape[:,1-i],[255,4450],'bandpass').astype(np.float32)
    for j,(delay,mul) in enumerate(((.375,.72),(.75,.39),(1.125,.183),(1.50,.085))):
        off=round(SR*(delay+.008*(i-.5)))
        fx[off:,(i+j)%2]+=delayed[:-off]*mul
longsend+=fx*.45
for i,reverb in space(longsend,3.95,.034,5200): fx[:,i]+=reverb
for i,reverb in space(shortsend,.81,.009,7200): fx[:,i]+=reverb
del longsend,shortsend,tape

print('14 / Dynamics',flush=True)
ducker=np.ones(N,dtype=np.float32)
for s,depth in kickevents:
    t=clock(.40)
    e=(1-ramp((t-.04)/.36))*ramp(t/.012)
    i=round((s-.013)*SR)
    ducker[i:i+len(t)]=np.minimum(ducker[i:i+len(t)],1-.51*depth*e)
beds*=ducker[:,None];low*=ducker[:,None]
fx*=(.37+.63*ducker[:,None]);notes*=(.7+.30*ducker[:,None])

# Hand-written ducking cues across the arrangement.
def dip(x,s,d,target,attack,release):
    i=round(s*SR);t=clock(d)
    x[i:i+len(t)]*=(1-(1-target)*env(t,attack,release))[:,None]
for stem in (beds,notes,low,fx,drums):
    dip(stem,19.52,.48,.15,.095,.04)
    dip(stem,39.83,4.98,.54,.16,.74)
    dip(stem,44.72,.28,.18,.079,.042)
    dip(stem,118.86,1.14,.26,.23,.052)
for stem in (beds,notes,low,fx,drums,detail):
    stem[:int(.055*SR)]*=ramp(clock(.055)/.055)[:,None]
    stem[-int(1.92*SR):]*=ramp(clock(1.92)[::-1]/1.92)[:,None]

stems={'air':beds,'theme':notes,'bass':low,'percussion':drums,'foley':detail,'reflections':fx}
mix=bus()
for name,track in stems.items():
    if flags.stems: write(ROOT/('stem-'+name+'.wav'),SR,track)
    mix+=track

def rms(x):return np.sqrt(np.mean(x*x))
def dbfs(v):return 20*np.log10(np.maximum(v,.0000001))
def master(x):
    # Mono sub, high-pass rumble, presence lift. A slow glue compressor works
    # in 10ms blocks, followed by a stereo-linked lookahead peak guard.
    x=filt(x,26,'highpass',2).astype('f')
    side=.5*(x[:,0]-x[:,1]);mid=.5*(x[:,0]+x[:,1])
    side=filt(side,138,'highpass')*1.11
    x[:,0]=mid+side;x[:,1]=mid-side
    x+=.33*filt(x,[900,6700],'bandpass',1)
    x+=.11*filt(x,[4200,11200],'bandpass',1)
    x-=.11*filt(x,[140,340],'bandpass',1)
    # A gentle upper shelf keeps switch details legible on small speakers.
    shelf=sig.butter(1,1350,btype='highpass',fs=SR,output='sos')
    x+=.82*sig.sosfiltfilt(shelf,x,axis=0)
    # Preserve the low note on headphones without masking the third harmonic.
    roll=sig.butter(2,76,btype='lowpass',fs=SR,output='sos')
    x-=.105*sig.sosfiltfilt(roll,x,axis=0)
    x=filt(x,16900,'lowpass',2).astype('f')
    win=SR//100
    avg=np.sqrt(np.mean(x.reshape((-1,win,2))**2,axis=(1,2)))
    avg=uniform_filter1d(avg,8)
    gr=np.maximum(dbfs(avg)+17,0)*.49
    for j in range(1,len(gr)):
        gr[j]=max(gr[j],gr[j-1]-.117)
    gr=uniform_filter1d(gr,6)
    x*=np.interp(np.arange(N)/win,np.arange(len(gr)),db(-gr))[:,None]
    x*=db(1.94+flags.gain)
    print('Premaster RMS %.2f dBFS, peak %.2f dBFS'%(dbfs(rms(x)),dbfs(np.abs(x).max())),flush=True)
    x=np.tanh(.77*x)/.77
    ceiling=db(-1.6)
    peaks=np.amax(np.abs(x),axis=1)
    guard=maximum_filter1d(peaks,1201)
    guard=uniform_filter1d(np.minimum(1.,ceiling/np.maximum(.000001,guard)),1057)
    print('Limiter max %.2f dB, active %.2f%%'%(dbfs(guard.min()),100*np.mean(guard<.998)),flush=True)
    return x*guard[:,None]

final=master(mix)
print('Master RMS %.2f dBFS, peak %.2f dBFS'%(dbfs(rms(final)),dbfs(np.abs(final).max())),flush=True)
for start in range(0,150,5):
    part=final[start*SR:(start+5)*SR]
    print('%3d–%3d s = %.1f dBFS, peak %.1f'%(start,start+5,dbfs(rms(part)),dbfs(np.abs(part).max())))
assert np.isfinite(final).all() and np.max(np.abs(final))<.99
# Dither to widely supported 16-bit PCM.
dither=(rng.random(final.shape,dtype=np.float32)-rng.random(final.shape,dtype=np.float32))
write(ROOT/'soundtrack.wav',SR,np.rint(final*32767+dither).astype('<i2'))
print('Saved soundtrack.wav',flush=True)
