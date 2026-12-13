import json, pathlib, sys, subprocess, textwrap
from PIL import Image, ImageDraw, ImageFont
root=pathlib.Path(sys.argv[1]).resolve(); original=pathlib.Path(sys.argv[2]).resolve(); studio=pathlib.Path(sys.argv[3]).resolve()
data=json.loads((root/'session.json').read_text()); W,H=1280,720
def run(*args): subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y',*map(str,args)],check=True)
def font(path,size): return ImageFont.truetype(str(studio/path),size)
display=font('fonts/space-grotesk/SpaceGrotesk_700Bold.ttf',47); body=font('fonts/manrope/Manrope_400Regular.ttf',23); mono=font('fonts/dm-mono/DMMono_400Regular.ttf',21); tiny=font('fonts/dm-mono/DMMono_400Regular.ttf',17)
segments=[]
def original_segment(name,ss,duration):
 p=root/name;run('-ss',ss,'-i',original,'-t',duration,'-vf','scale=1280:720,fps=24,format=yuv420p','-c:v','libx264','-preset','fast','-crf',19,'-c:a','aac','-ar',48000,'-ac',2,p);segments.append(p)
original_segment('intro.mp4',0,25)
dur=8
for i,s in enumerate(data['scenes']):
 lines=[]
 for line in s['lines']:
  lines.extend(textwrap.wrap(line,width=90,replace_whitespace=False,drop_whitespace=False) or [''])
 if len(lines)>11:
  # Preserve the full response in the adjacent JSON rather than silently implying it fits.
  lines=lines[:10]+['[Full response in session.json]']
 for frame in range(dur*12):
  im=Image.new('RGB',(W,H),'#080b12');d=ImageDraw.Draw(im)
  d.text((67,35),'OCTO-ARMS  /  MAIN v0.3.0',font=tiny,fill='#ff814e')
  d.text((1212,35),f'{i+1:02d} / {len(data["scenes"]):02d}',font=tiny,fill='#aeb6c6',anchor='ra')
  d.line((67,74,1213,74),fill='#303744',width=2)
  d.text((67,99),s['title'],font=display,fill='#f4f2e9')
  d.text((70,164),s['subtitle'],font=body,fill='#aeb6c6')
  d.rounded_rectangle((67,218,1213,650),radius=18,fill='#121722',outline='#303744',width=2)
  for k,col in enumerate(['#ff632e','#d99b5c','#95e3dc']):d.ellipse((91+k*21,237,103+k*21,249),fill=col)
  d.text((173,235),'RECORDED MCP RESPONSES  /  SYNTHETIC FIXTURE',font=tiny,fill='#aeb6c6')
  d.line((90,267,1190,267),fill='#303744',width=1)
  shown=min(len(lines),1+frame//5)
  for j,line in enumerate(lines[:shown]):
   d.text((94,284+j*29),line,font=mono,fill='#ff814e' if line.startswith('>') else '#f4f2e9')
  d.rectangle((67,682,1213,685),fill='#303744');d.rectangle((67,682,67+1146*(i+frame/(dur*12))/len(data['scenes']),685),fill='#ff632e')
  im.save(root/f'frame-{frame:03}.png')
 p=root/f'scene-{i:02}.mp4'
 run('-framerate',12,'-i',root/'frame-%03d.png','-ss',25+i*dur,'-i',studio/'audio/soundtrack.wav','-t',dur,'-map','0:v','-map','1:a','-vf','fps=24,format=yuv420p','-af','volume=0.65','-c:v','libx264','-preset','fast','-crf',19,'-c:a','aac','-ar',48000,'-ac',2,p);segments.append(p)
 for f in root.glob('frame-*.png'):f.unlink()
original_segment('outro.mp4',145,5)
concat=root/'concat.txt';concat.write_text('\n'.join("file '"+str(p)+"'" for p in segments))
run('-f','concat','-safe',0,'-i',concat,'-c','copy','-movflags','+faststart',root/'Octo-Arms-main-v0.3.mp4')
for p in segments:p.unlink()
concat.unlink()
print('Rendered',root/'Octo-Arms-main-v0.3.mp4')
