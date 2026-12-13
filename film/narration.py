"""Regenerate the voiceover and subtitle track with Kokoro v1.0 ONNX."""
from pathlib import Path
import sys, os, numpy as np, scipy.io.wavfile as sf
from kokoro_onnx import Kokoro
root=Path(__file__).resolve().parent
model=Path(sys.argv[1])
voice=Kokoro(str(model/'kokoro.onnx'),str(model/'voices.bin'))
# Entry, latest exit, speech. Room between cues is part of the edit.
script=[
(0.85,3.9,"Tomorrow is the robotics fair."),
(4.35,8.96,"The meeting time, the entrance, the packing list. All in yesterday's chat."),
(10.05,12.95,"Today, your assistant starts over."),
(13.45,16.25,"What did we decide?"),
(20.34,24.7,"Meet Octo Arms. A local memory for your A I assistant."),
(25.24,29.9,"One search brings back the plan, right down to the side entrance."),
(30.16,34.86,"Need a new tool? Show it how to turn messy notes into a checklist."),
(35.13,39.78,"When two rules fit, it asks a question that tells them apart."),
(40.45,42.45,"Who gets the final say?"),
(43.27,44.67,"You do."),
(45.27,49.66,"Trim the spaces. Drop duplicates. Make a checklist."),
(50.42,54.82,"Next time, your assistant can use the tool you taught it."),
(56.17,59.5,"Here's the whole thing running locally."),
(60.45,67.15,"This is a recorded terminal session. A test client connects to the Node server over M C P. No model key required."),
(68.1,74.77,"We save three linked notes for our school robotics club. Then we stop the server and start it again."),
(75.37,82.92,"We only search for robotics fair. The server ranks the words, then follows the links to the entrance and the meeting time."),
(83.33,89.81,"Each result has a source I D, so the assistant can point back to the original decision."),
(90.23,97.28,"Now we teach it a packing list. Ninety six possible rules. Just two reproduce our example."),
(97.83,104.59,"Should spaces matter? We pick the output with one motor. Only one rule fits both examples."),
(105.14,111.68,"The test approver denies the first request. Watch the tool count. Eleven before, eleven after."),
(112.12,119.75,"The second request waits. A human would review these exact steps with a separate key. This test scripts that decision."),
(120.25,124.86,"After approval, the client discovers a twelfth tool. No restart."),
(125.38,130.18,"Try a different list. Two wheels go in. Only one comes out."),
(130.67,135.07,"It survives a restart. We remove it and verify it's gone."),
(135.66,140.08,"For a student club, that means less time repeating instructions."),
(140.56,144.98,"The rules stay on your machine. You can read every step."),
(145.55,149.1,"Octo Arms. One brain. Many arms.")
]
track=np.zeros(150*24000,dtype=np.float32)
def ts(t):
    m,s=divmod(round(t*1000),60000)
    return f'00:{m:02d}:{s//1000:02d},{s%1000:03d}'
subs=[]
for j,(a,b,text) in enumerate(script):
    wav,sr=voice.create(text,voice='af_heart',speed=1.035,lang='en-us')
    assert sr==24000
    ids=np.flatnonzero(abs(wav)>.008)
    wav=wav[max(0,ids[0]-1350):ids[-1]+2000]
    duration=len(wav)/sr;rate=max(1,duration/(b-a))
    if rate>1.025:
        wav,sr=voice.create(text,voice='af_heart',speed=min(rate*1.06,1.24),lang='en-us')
    if len(wav)>(b-a)*sr:
        import subprocess
        wav=np.frombuffer(subprocess.check_output(['ffmpeg','-loglevel','error','-f','f32le','-ar','24000','-ac','1','-i','-','-af','atempo='+str(len(wav)/((b-a-.025)*sr)),'-f','f32le','-'],input=wav.astype('float32').tobytes()),dtype='float32').copy()[:int((b-a)*sr)]
    wav=wav*(.118/np.sqrt(np.mean(wav*wav)))
    wav[:200]*=np.linspace(0,1,200);wav[-300:]*=np.linspace(1,0,300)
    track[round(a*sr):round(a*sr)+len(wav)]=wav
    print(j,round(duration,2),round(rate,2),len(wav)/sr,flush=True)
    s=text.replace('Octo Arms','Octo-Arms').replace('M C P','MCP').replace('A I','AI').replace('I D','ID').replace('Ninety six','Ninety-six')
    subs.append(f'{j+1}\n{ts(a)} --> {ts(min(b,a+len(wav)/sr+.18))}\n{s}\n')
sf.write(root/'audio'/'narration.wav',24000,(np.tanh(track)*32767).astype(np.int16))
(root/'Octo-Arms.srt').write_text('\n'.join(subs))
