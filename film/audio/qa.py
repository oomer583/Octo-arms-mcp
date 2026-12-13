"""Measure output without rendering it again. Requires NumPy, SciPy, FFmpeg."""
from pathlib import Path
import numpy as np
from scipy import signal
from scipy.io.wavfile import read
import subprocess as sp

file=Path(__file__).with_name('soundtrack.wav')
sr,w=read(file)
assert sr==48000 and w.shape==(150*48000,2)
x=w.astype('f')/32768
print('Time',len(x)/sr,'seconds, channels',x.shape[1])
print('Left / right / mono RMS dBFS',np.round(20*np.log10([x[:,0].std(),x[:,1].std(),x.mean(axis=1).std()]),2))
assert np.max(abs(x))<.99
print('Peak dBFS',round(float(20*np.log10(abs(x).max())),2))
print('Stereo correlation',round(float(np.corrcoef(x.T)[0,1]),3))
f,P=signal.welch(x.mean(axis=1),sr,nperseg=8192)
for lo,hi in zip((0,30,60,120,250,500,1000,2000,4000,8000,16000),(30,60,120,250,500,1000,2000,4000,8000,16000,24000)):
    print('Band %d to %d Hz, %.1f dBFS'%(lo,hi,10*np.log10((P[(f>=lo)&(f<hi)]*f[1]).sum())))
cmd=['ffmpeg','-hide_banner','-nostats','-i',str(file),'-af','ebur128=peak=true','-f','null','-']
r=sp.run(cmd,capture_output=True,text=True,check=True)
print(r.stderr.split('Summary:')[-1])
