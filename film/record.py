"""Record the real MCP demo in a pseudoterminal as an asciicast v2."""
import sys, time, os, json, pathlib, pty, fcntl, termios, struct
base=pathlib.Path(__file__).resolve().parent
os.chdir(sys.argv[1] if len(sys.argv)>1 else base.parent/'octo')
start=time.monotonic()
pid,fd=pty.fork()
if pid==0:
    fcntl.ioctl(1,termios.TIOCSWINSZ,struct.pack('HHHH',15,76,0,0))
    os.execlp('node','node','scripts/session.js')
out=[dict(version=2,width=76,height=15,command="node scripts/session.js",title="Octo-Arms / local MCP session")]
while True:
    try: b=os.read(fd,65536)
    except OSError: break
    if not b: break
    out.append([round(time.monotonic()-start,4),"o",b.decode()])
status=os.waitpid(pid,0)[1]
assert status==0,status
txt=''.join(e[2] for e in out[1:])
assert txt.count('\033[2J')==10
assert not any(bad in txt for bad in ['http://','/review','/approve','Bearer ','SECRET='])
(base/'session.cast').write_text(''.join(json.dumps(e,ensure_ascii=False)+'\n' for e in out))
print(txt.replace('\033[2J\033[H','\n'))
