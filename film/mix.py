"""Duck the synthetic score smoothly for each spoken cue, then limit peaks."""
import numpy as np
from scipy.io import wavfile as wf
from scipy import signal
from scipy.ndimage import maximum_filter1d, gaussian_filter1d
from pathlib import Path
root=Path(__file__).resolve().parent/'audio'
sr,m=wf.read(root/'soundtrack.wav')
vs,v=wf.read(root/'narration.wav')
assert sr==48000 and vs==24000
m=m.astype('float32')/32768
v=signal.resample_poly(v.astype('float32')/32768,2,1)
v=signal.sosfilt(signal.butter(2,74,'highpass',fs=sr,output='sos'),v)
n=len(v)
a=maximum_filter1d(abs(v).reshape(-1,480).max(axis=1),size=48)
env=gaussian_filter1d((a>.022).astype(float),7)
gain=np.interp(np.arange(n)/480,np.arange(len(env)),env)
music=m*(.69-.465*gain[:,None])
voice=.91*np.tanh(1.95*v)
mix=voice[:,None]+music
peak=maximum_filter1d(abs(mix).max(axis=1),size=1800)
lim=gaussian_filter1d(np.maximum(peak,0.883)[::96],2)
mix*=np.minimum(1,.858/np.interp(np.arange(n)/96,np.arange(len(lim)),lim))[:,None]
wf.write(root/'mix.wav',sr,(32767*np.clip(mix,-.89,.89)).astype('int16'))
