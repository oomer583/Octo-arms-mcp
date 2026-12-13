'use strict';
const fs=require('node:fs'), {spawn,execFileSync}=require('node:child_process'), {once}=require('node:events');
process.chdir(__dirname);
const paint=require('./studio');
const cuts=[0,13,20,25,40,50,55,60,75,90,105,120,135,150];
const fps=24;
for(const dir of ['renders','frames'])fs.mkdirSync(dir,{recursive:true});
async function render(a,b){
  const proc=spawn('ffmpeg',['-loglevel','error','-y','-f','rawvideo','-s','1920x1080','-pix_fmt','rgba','-r','24','-i','-','-an','-vf','format=yuv420p','-c:v','libx264','-preset','veryfast','-threads','2','-crf','16','-g','48','renders/'+a+'.mp4'],{stdio:['pipe','inherit','inherit']});
  const done=once(proc,'close');
  for(let i=a*fps;i<b*fps;i++){
    const data=paint(i/fps).data();
    if(!proc.stdin.write(data)) await once(proc.stdin,'drain');
  }
  proc.stdin.end();if((await done)[0])throw Error('Failed '+a);console.log('Rendered',a,b);
}
function join(){
  fs.writeFileSync('renders/list.txt',cuts.slice(0,-1).map(v=>"file '"+v+".mp4'").join('\n'));
  execFileSync('ffmpeg',['-loglevel','error','-y','-f','concat','-safe','0','-i','renders/list.txt','-i','audio/mix.wav','-map','0:v','-map','1:a','-c:v','copy','-c:a','aac','-b:a','256k','-ar','48000','-movflags','+faststart','-t','150','Octo-Arms.mp4']);
}
async function main(){
  const args=process.argv.slice(2);
  if(args[0]==='--proof'){
    for(const t of args.slice(1).map(Number))fs.writeFileSync('frames/'+t+'.jpg',paint(t).toBuffer('image/jpeg',91));
    return;
  }
  if(args[0]==='--join')return join();
  if(args[0]==='--part')return render(+args[1],+args[2]);
  const todo=cuts.slice(0,-1).filter(x=>x>=+(args[0]||0)&&x<+(args[1]||150));
  async function worker(){while(todo.length){const a=todo.shift(); const p=spawn(process.execPath,['render.js','--part',a,cuts[cuts.indexOf(a)+1]],{stdio:'inherit'});if((await once(p,'exit'))[0])throw Error('render '+a)}}
  await Promise.all([worker(),worker(),worker()]);if(!args.length)join();
}
main().catch(e=>{console.error(e);process.exit(1)});
