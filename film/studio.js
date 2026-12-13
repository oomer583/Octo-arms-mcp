'use strict';
// Coordinates in 1920x1080 title-safe space. Every frame is a pure function
// of the edit time, so the same code renders stills, thumbnails and motion.
const {createCanvas,GlobalFonts}=require('@napi-rs/canvas'), fs=require('node:fs'), path=require('node:path');
const src=require('./trace.json');require('./art/octopus');
for (const [folder,alias,file] of [['space-grotesk','Display','SpaceGrotesk_700Bold'],['manrope','Body','Manrope_400Regular'],['manrope','Heavy','Manrope_700Bold'],['dm-mono','Code','DMMono_400Regular']]) {
  GlobalFonts.registerFromPath(path.join(__dirname,'fonts',folder,file+'.ttf'),alias);
}
const W=1920,H=1080,ink='#080b12',paper='#f4f2e9',co='#ff632e',hot='#ff814e',slate='#aeb6c6',deep='#121722',line='#303744',ice='#95e3dc';
const {sin,cos,PI,min,max,pow,abs,round,floor}=Math, tau=PI*2;
const cl=x=>max(0,min(1,x)), ease=x=>1-(1-cl(x))**4, smooth=x=>(x=cl(x),x*x*(3-2*x)), mix=(a,b,x)=>a+(b-a)*x;
const rand=i=>{let a=sin(i*12.9898+78.233)*43758.5453;return a-floor(a)};
let c, T=0, fg=paper;
function saved(f){c.save();f();c.restore()}
function move(x,y,z,rot,f){saved(()=>{c.translate(x,y);c.rotate(rot);c.scale(z,z);f()})}
function opacity(a,f){if(a>0)saved(()=>{c.globalAlpha*=cl(a);f()})}
function rect(x,y,w,h,col,r=0){c.fillStyle=col;if(!r)return c.fillRect(x,y,w,h);c.beginPath();c.roundRect(x,y,w,h,r);c.fill()}
function ring(x,y,r,col,w=1){if(r<.1)return;c.beginPath();c.arc(x,y,r,0,tau);c.lineWidth=w;c.strokeStyle=col;c.stroke()}
function dot(x,y,r,col){if(r<.1)return;c.beginPath();c.arc(x,y,r,0,tau);c.fillStyle=col;c.fill()}
function seg(x,y,u,v,col,w=1){c.beginPath();c.moveTo(x,y);c.lineTo(u,v);c.lineWidth=w;c.strokeStyle=col;c.stroke()}
function glow(x,y,r,col){const g=c.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,col);g.addColorStop(1,col.slice(0,7)+'00');rect(x-r,y-r,r*2,r*2,g)}
function type(s,x,y,size=54,col=paper,face='Display',align='center',maxw=1760,tracking=null){
  c.font=size+'px '+face;c.textAlign=align;c.textBaseline='middle';
  c.letterSpacing=(tracking??(face==='Display'?-size*.047:face==='Code'?0: -size*.025))+'px';
  c.fillStyle=col;c.fillText(String(s),x,y,maxw);c.letterSpacing='0px';
}
function mono(s,x,y,size=27,col=slate,align='left',maxw=1700){type(s,x,y,size,col,'Code',align,maxw)}
function words(s,x,y,size,u,color=paper,limit=1730,face='Display'){
  const ls=s.split(' '), gap=size*.235;c.font=size+'px '+face;c.letterSpacing=-size*.047+'px';
  const widths=ls.map(l=>c.measureText(l).width);c.letterSpacing='0px';
  const w=widths.reduce((a,b)=>a+b,0)+gap*(ls.length-1);
  move(x,y,min(1,limit/w),0,()=>{let left=-w/2;ls.forEach((l,i)=>{
    const a=ease((u-.079*i)/.46);
    opacity(a,()=>type(l,left, (1-a)*size*.56,size,color,face,'left'));
    left+=widths[i]+gap;
  })});
}
function mark(x,y,r,col=co,phase=0){
  move(x,y,r,phase,()=>{for(let j=0;j<8;j++){
    c.rotate(tau/8);c.beginPath();c.moveTo(0,-.25);c.bezierCurveTo(.35,-.45,.45,-.66,.2,-.95);
    c.lineCap='round';c.lineWidth=.151;c.strokeStyle=col;c.stroke();
  }});
}
function sea(t,amount=1){
  glow(1250+360*sin(t*.24),400,1210,'#18335553');
  opacity(amount,()=>{
    for(let i=1;i<510;i++){
      let z=.4+rand(311+i)*.7;let x=(rand(i+74)*2140+50*sin(t*.43+i)+t*7*z)%2140-100;
      let y=(rand(77*i)*1300+50*cos(t*.25+i*.3)+1300-t*6*z)%1300-100;
      c.globalAlpha=amount*(.08+.25*rand(i+319))*(.7+.26*sin(i+2*t));
      dot(x,y,(i%38===0?4:1.75)*z,i%4===0?hot:'#dbe5ff');
    }
  });
}
function sonar(x,y,t,k=1,col=co){
  for(let i=0;i<6;i++){let q=(i+t*.88+36)%6/6;
    opacity(.52*(1-q)*k,()=>ring(x,y,q*1130,col,1.5));
  }
  for(let j=0;j<120;j++){
    let a=t*.06+j*tau/120;const len=j%10?6:24;
    opacity(k*.5,()=>seg(x+476*cos(a),y+476*sin(a),x+(476+len)*cos(a),y+(476+len)*sin(a),col,1.2));
  }
}
function oct(t,x,y,size,progress=1,angle=0,quality=.8){
  glow(x,y,size*.62,'#c839121d');drawOctopus(c,t,{x,y,size,progress,angle,quality});
}
function ribbon(t,alpha=1,y0=520,n=70,col=co){
  saved(()=>{c.lineWidth=1.1;c.strokeStyle=col;
    for(let l=0;l<n;l++){
      const v=l/n;c.globalAlpha=alpha*(.15+.72*pow(sin(PI*v),5));c.beginPath();
      for(let i=0;i<=140;i++){
        const x=i/140, a=x*8+v*.89+t*1.7;
        const y=y0+160*sin(a)+110*cos(t*.5+x*6+v*2.2)+305*(v-.5)*sin(5*x+t);
        c.lineTo(-30+x*1990,y);
      }
      c.stroke();
    }
  });
}
function panel(x,y,w,h,color=deep,r=24){rect(x,y,w,h,'#ffffff27',r);rect(x+1.3,y+1.3,w-2.6,h-2.6,color,r-1.3)}
function pill(s,x,y,width,col=co,txt=ink,sz=30){rect(x-width/2,y-35,width,70,col,35);type(s,x,y,sz,txt,'Heavy','center',width-34)}
function tick(x,y,sz,p=1,col=ice){saved(()=>{c.lineCap='round';c.lineJoin='round';c.lineWidth=sz*.135;c.strokeStyle=col;
  c.beginPath();c.moveTo(x-sz*.48,y);c.lineTo(x-sz*.13,y+sz*.32);c.lineTo(x+sz*.5,y-sz*.38);c.stroke()})}
function background(color=ink){rect(0,0,W,H,color)}
function chapter(s,detail,u,title,explain){
  sea(T,.35);glow(240,950,800,'#f335090c');
  mark(109,89,31,co,T*.08);type('Octo-Arms',163,89,41,paper,'Display','left');
  mono(s.toUpperCase(),1815,90,27,hot,'right');
  seg(100,147,1820,147,line,2);
  if(title) words(title,960,256,89,u,paper,1650);
  if(explain)opacity(ease((u-.26)/.45),()=>type(explain,960,355,39,slate,'Body','center',1690));
  mono(detail,107,984,26,slate);
  mono('MCP   /   LOCAL REPLAY',1810,984,24,slate,'right');
  rect(100,1030,1720,3,line);rect(100,1030,1720*cl((T-60)/90),3,co);
}
function rowCode(s,x,y,col=paper,sz=38,maxw=1420){mono(s,x,y,sz,col,'left',maxw)}
function lists(x,y,w,h,label,items,age,opts={}){
  const bg=opts.bg||deep;panel(x,y,w,h,bg);mono(label,x+41,y+48,25,opts.accent||hot,'left',w-76);
  seg(x+40,y+88,x+w-40,y+88,line,2);
  items.forEach((s,j)=>{const p=ease((age-j*.16)/.43);opacity(p,()=>{
    let yy=y+94+(j+.5)*(h-118)/items.length;
    if(opts.check){ring(x+57,yy,18,ice,2);tick(x+57,yy,18,1);s=s.replace(/^- \[ \] /,'')}
    rowCode(s,x+(opts.check?103:40)+40*(1-p),yy,opts.text||paper,opts.font||45,w-(opts.check?150:80));
  })});
}
function links(x1,y1,x2,y2,k,frac){
  saved(()=>{let dx=x2-x1;c.strokeStyle='#ef6429';c.lineWidth=3;
    c.beginPath();c.moveTo(x1,y1);c.bezierCurveTo(x1+.5*dx,y1,x2-.5*dx,y2,x2,y2);c.stroke();
    const v=(frac%1+1)%1;const x=x1+dx*(1.5*v-1.5*v*v+v*v*v), y=y1+(y2-y1)*smooth(v);
    dot(x,y,8*k,paper);glow(x,y,60,'#ff5b20cc');
  });
}
function pointer(x,y,a=1){
  move(x,y,a,-.14,()=>{c.beginPath();c.moveTo(0,0);c.lineTo(12,80);c.lineTo(29,59);c.lineTo(46,93);c.lineTo(62,85);c.lineTo(44,52);c.lineTo(72,49);c.closePath();
  c.lineJoin='round';c.strokeStyle=ink;c.lineWidth=6;c.stroke();c.fillStyle=paper;c.fill()});
}
function launch(t){
  if(t<4){
    sea(t);sonar(960,530,t,.82);
    const a=ease((t-.15)/1.2);const radius=7+4*sin(t*PI*2);
    glow(960,536,610,'#e941161b');
    opacity(1-a,()=>dot(960,536,radius,hot));
    move(960,530,.88+.12*a+.024*t,0,()=>{
      opacity(a,()=>{type('08',-70,0,388,paper,'Display','right');type('15',64,0,388,paper,'Display','left');
        dot(0,-60,23,co);dot(0,50,23,co)});
      opacity(ease((t-.75)/.56),()=>mono('ROBOTICS FAIR     /     TOMORROW',0,-235,30,hot,'center'));
      opacity(ease((t-1.4)/.42),()=>type('Where do we meet?',0,214,62,paper,'Body'));
    });
  } else if(t<9.5){
    let u=t-4, gone=smooth((u-4.4)/1.05);
    sea(t);ribbon(t*.31,.34,563);
    const data=['Meet at 8:15.','Use the side entrance.','Servo, battery, servo…'];
    mono('YESTERDAY    /    CLUB CHAT',960,108,28,hot,'center');
    for(let i=0;i<3;i++){
      const a=ease((u-i*.74)/.62);let xx=960+(i===1?132:-130);
      move(xx+(1-a)*(i===1?1:-1)*1200+gone*(1200-1500*i),303+220*i+gone*1080,.9+.1*a,(i-1)*.038+sin(t+i)*.017+gone*(i-.6),()=>{
        panel(-575,-94,1150,188,i===1?'#f3eee5':'#101723',46);
        dot(-475,0,51,i===1?ink:co);mark(-475,0,28,i===1?co:ink,t*.3);
        type(data[i],-383,0,76,i===1?ink:paper,'Display','left',905);
      });
    }
  } else if(t<13){
    let u=t-9.5;
    const which=u<1.5;const q=which?u:u-1.5;
    if(!which)background(paper);
    move(960,520,1+.038*q,0,()=>{
      words(which?'New chat.':'Same project.',0,0,224,q,which?paper:ink);
      if(q>.42)rect(0,160,(which?1000:1420)*ease((q-.42)/.55),8,co);
    });
  } else if(t<20){
    let u=t-13;sea(t);sonar(960,540,t,.28);
    const collapse=smooth((u-2.55)/1.4);
    opacity(1-collapse,()=>{
      mono('ASK YOUR ASSISTANT',960,300,28,hot,'center');
      const s='What did we decide?';
      [...s].forEach((ch,i)=>{const a=ease((u-i*.042)/.33);
        const x=(i-(s.length-1)/2)*81;
        move(960+mix(x,0,collapse),524+(1-a)*86+sin(i*13)*285*collapse,1-collapse,i*.35*collapse,()=>opacity(a,()=>mono(ch,0,0,129,paper,'center')));
      });
    });
    let k=cl((u-2.22)/3.05);
    if(k>0)oct(t,960,546,1020+900*pow(1-k,2)+200*smooth((u-5.2)/1.8),k,-.2+u*.03);
    opacity(smooth((u-3.7)/1.7),()=>{mono('01',118,510,25,hot);mono('RECALL',118,560,28,paper);mono('02',1800,510,25,hot,'right');mono('TEACH',1800,560,28,paper,'right')});
  } else if(t<25){
    let u=t-20;sea(t);sonar(1450,475,t,.35);
    oct(t,1440+75*sin(u*.38),556,1230+64*u,1,-.16);
    const g=c.createLinearGradient(0,0,1400,0);g.addColorStop(0,ink);g.addColorStop(.54,'#080b12fa');g.addColorStop(.96,'#080b1200');rect(0,0,1400,1080,g);
    let a=ease(u/.6);
    move(121-144*(1-a),520,1,0,()=>{
      mark(43,-196,42,co,u*.4);type('Octo-Arms',0,0,196,paper,'Display','left',1050);
      opacity(ease((u-.48)/.7),()=>type('Local memory for AI assistants.',7,164,55,slate,'Body','left',925));
    });
  } else if(t<30){
    let u=t-25;sea(t,.8);ribbon(.14*t,.16);
    let k=ease((u-1)/.86);
    const xx=mix(960,477,k);
    for(let i=0;i<2;i++){
      const a=ease((u-1-i*.52)/.83);
      let y=365+i*342;opacity(a,()=>{
        links(xx+225,540,1130,y,1,u*.6-i*.5);
        move(1450,y,.94+.06*a,0,()=>{panel(-336,-98,672,196);mono('m'+(i+2)+'    /    '+(i?'SETUP':'ACCESS'),-282,-42,24,hot);
          type(src.recall.results[i+1].title,-282,28,54,paper,'Display','left',568)});
      });
    }
    move(xx,540,1.28-.28*k,0,()=>{ring(0,0,241,co,2);dot(0,0,226,co);
      mono('m1   /   PROJECT',0,-57,25,ink,'center');type('Robotics fair',0,19,58,ink)});
    words('One search follows the links.',960,934,69,u-.6,paper);
  } else if(t<35){
    let u=t-30;background(paper);
    mono('TEACH BY EXAMPLE',960,123,30,ink,'center');words('Make a packing list.',960,281,121,u,ink);
    const delta=smooth((u-1.75)/.88);
    ['Servo','Battery','Servo'].forEach((text,i)=>{
      let a=ease((u-.42-i*.22)/.49);let y=480+i*161-i*delta*4;
      if(i===2)y=mix(y,480,delta);
      opacity(a*(i===2?1-delta:1),()=>move(960+800*(1-a),y,1,0,()=>{
        rect(-410,-67,820,134,i===1?co:ink,21);
        opacity(delta,()=>{ring(-330,0,28,paper,4);tick(-330,0,29,1,paper)});
        type(text,-321+delta*69,0,73,paper,'Display','left');
      }));
    });
    opacity(ease((u-2.77)/.5),()=>mono('2 UNIQUE ITEMS',960,863,34,ink,'center'));
  } else if(t<40){
    let u=t-35;sea(t);ribbon(.33*t,.25,655);words('Two rules fit.',960,234,139,u);
    let a=ease((u-.36)/.75);
    for(let i=0;i<2;i++){
      move(960+(-420+840*i)*a,575,1,.049*(i?1:-1)*a,()=>{
        panel(-378,-160,756,320,i?'#212129':deep,44);
        mono('0'+(i+1),-305,-98,28,hot);
        type(i?'Trim spaces':'Keep spaces',0,-17,81);
        mono(i?'“Motor”':'“  Motor ”',0,86,45,i?ice:slate,'center');
      });
    }
    words('The assistant asks.',960,893,77,u-1.61,hot);
  } else if(t<45){
    let u=t-40;
    const col=u<2.5?ink:co;background(col);
    if(u<2.5){sonar(960,540,t*.04,.5);words('Who decides?',960,525,214,u,paper)}
    else {words('You do.',960,513,288,u-2.5,ink);
      pointer(1450-245*ease((u-3.55)/1.1),870-230*ease((u-3.55)/1.1),1.5)}
  } else if(t<50){
    let u=t-45;sea(t);sonar(960,538,t,.41);
    let r=smooth(u/1.35);opacity(1-r,()=>dot(960,540,1100*(1-r),co));
    const j=min(2,floor(u/1.5));
    const tx=['Trim.','Deduplicate.','Checklist.'][j];
    let v=u-1.5*j;
    opacity(ease(v/.34),()=>move(960,522,1+.05*v,0,()=>{type(tx,0,0,218,paper);mono('APPROVED    /    '+(j+1)+' OF 3',0,-188,29,hot,'center')}));
    for(let i=0;i<3;i++)rect(718+164*i,748,150,9,i<=j?co:line,4);
  } else if(t<55){
    let u=t-50;sea(t);oct(t,250-100*u,500,1540,1,-.45);
    panel(732,187,1000,715,'#0c111b',45);
    mono('arm_pack_list',823,304,35,hot);
    seg(823,373,1635,373,line,2);
    ['Servo','Battery'].forEach((s,i)=>{let a=ease((u-.35-i*.65)/.5);
      ring(867,506+i*140,37,a>.8?ice:line,3);opacity(a,()=>tick(867,506+i*140,34,1));
      type(s,954,506+i*140,82,paper,'Display','left')});
    opacity(ease((u-2)/.5),()=>type('Ready for 8:15.',823,790,57,hot,'Body','left'));
  } else {
    let u=t-55;sea(t);ribbon(t*.38,.35,570);
    mark(960,277,95,co,.05*t+1.4*(1-ease(u/.92)));
    words('Octo-Arms',960,530,218,u);
    opacity(ease((u-.62)/.53),()=>type('Remember the plan. Teach the next step.',960,744,60,paper,'Body'));
    opacity(ease((u-1.2)/.45),()=>mono('M O D E L   C O N T E X T   P R O T O C O L',960,903,23,hot,'center'));
  }
}
const canvas=createCanvas(W,H);
function paint(t){
  T=t;c=canvas.getContext('2d');c.save();background();if(t<60)launch(t);else walk(t);
  if(t<.36||t>149.1)opacity(t<1?1-t/.36:(t-149.1)/.9,()=>background('#000000'));
  c.restore();return canvas;
}
module.exports=paint;

// Terminal playback uses the recorded stream, including newlines, ordering
// and frame clears. Stretch the timing between writes to leave reading time.
const clips=[];
for (const [ts,kind,data] of fs.readFileSync(path.join(__dirname,'session.cast'),'utf8').trim().split('\n').slice(1).map(JSON.parse)){
  if(kind!=='o')continue;
  if(data.startsWith('\x1b[2J'))clips.push({ts,rows:[]});
  const cur=clips.at(-1);
  cur.rows.push({dt:ts-cur.ts,data:data.replace('\x1b[2J\x1b[H','').replaceAll('\r','')});
}
function terminal(n,age,x,y,w,h,sz=40,slow=2.5){
 const clip=clips[n];const a=ease(age/.56);
 move(x+w/2,y+h/2+26*(1-a),.97+.03*a,0,()=>{
   panel(-w/2,-h/2,w,h,'#0e141e',30);
   const xx=-w/2+46,yy=-h/2;
   dot(xx+9,yy+49,8,co);
   mono('PTY   /   node scripts/session.js',xx+39,yy+49,24,slate);
   mono('RECORDED',w/2-43,yy+49,24,slate,'right');
   seg(xx,yy+94,-xx,yy+94,line,2);
   let lines=clip.rows.filter(l=>l.dt*slow<=age).map(l=>l.data).join('').split('\n');
   const lineHeight=Math.min(sz*1.51,(h-137)/(clip.rows.map(l=>l.data).join('').split('\n').length-.55));
   lines.forEach((line,i)=>{
     const color=i===0?hot:/denied|false/.test(line)?'#ffaf7d':/true|done|^added|^1 rule/.test(line)?ice:paper;
     mono(line,xx,yy+145+i*lineHeight,sz,color,'left',w-90);
   });
   if(sin(age*6)>0 && (145+(lines.length-1)*lineHeight)<h-25)rect(xx,yy+136+(lines.length-1)*lineHeight,sz*.57,sz*.66,slate);
 });
}
function circles(t,x,y,active){
 for(let i=0;i<96;i++){
   const col=i%12,row=floor(i/12),on=(i===34||i===65)&&active===2||i===65&&active===1;
   let dt=cl((t-1.1)-.02*i);
   let px=x+col*40, py=y+row*41;
   dot(px,py,8+1.4*sin(t*4+i),on&&dt>0?hot:dt>.75?'#323c4d':'#c0c6d2');
   if(on&&dt>.55)ring(px,py,14+sin(t*4),co,2);
 }
}
function proofLabel(title,cap,u,ok=true){
  move(1512,640,.97+.03*ease(u),0,()=>{
    const col=ok?ice:hot;
    opacity(.32,()=>sonar(0,0,T,.46,col));
    dot(0,0,168,'#0d1620');ring(0,0,173,col,2);
    type(title,0,-14,108,col,'Display','center',312);
    mono(cap,0,65,23,paper,'center',295);
  });
}
function walk(t){
  let u;
  if(t<67.6){
    u=t-60;chapter('Connect','npm run session',u,'A real local session','A test client talks to Octo-Arms over HTTP. All examples use disposable data.');
    terminal(0,u,113,435,1102,444,40,3);
    move(1520,650,1,0,()=>{sonar(0,0,t,.18);mark(0,-32,99,co,t*.3);mono('NODE.JS   /   MCP',0,125,28,slate,'center')});
  } else if(t<75){
    u=t-67.6;chapter('Save','Local JSON graph',u,'Three notes. One project.','The club links an access decision and a meeting time to the fair.');
    terminal(1,u,110,426,1180,452,41,4);
    const p=ease((u-1.8)/.72);
    for(let j=0;j<2;j++)opacity(p,()=>{const yy=535+j*222;links(1410,647,1700,yy,1,u*.45-j*.3);dot(1700,yy,53,co);mono('m'+(j+2),1700,yy,36,ink,'center')});
    dot(1410,647,53,paper);mono('m1',1410,647,36,ink,'center');
    opacity(ease((u-4.73)/.4),()=>pill('Server restarted',1562,858,364,ice,ink,31));
  } else if(t<90){
    u=t-75;const k=t<83?0:1;
    chapter('Recall','memory_recall   /   BM25 + one hop',u,k?'Where did it come from?':'Now ask for “robotics fair”.',k?'Each ID points to the saved note. Each link explains why it appeared.':'The words match one project. Its links bring back two more notes.');
    terminal(2,u,120,404,1010,510,40,4.4);
    [0,1,2].forEach((j)=>{
      const a=ease((u-1.2-j*1.27)/.56);
      opacity(a,()=>{let y=483+j*151;
        const r=src.recall.results[j];
        if(j)seg(1255,y-110,1255,y-36,line,3);
        dot(1255,y,36,j?hot:paper);mono(r.id,1255,y,26,ink,'center');
        type(r.title,1320,y-19,41,paper,'Heavy','left',490);
        mono(j?r.via.relation+' m1':'direct word match',1320,y+36,26,j?hot:slate,'left');
      })
    });
    if(k){const j=t<86.4?1:2;opacity(.13,()=>rect(146,530+(j+1)*49.7,954,48,co,7));ring(1255,483+j*151,47+5*sin(t*3),co,2)}
  } else if(t<105){
    const next=t>=97.5;u=t-(next?97.5:90);
    chapter('Teach','Programming by example',u,next?'Should spaces count?':'Show a packing list once.',next?'The second example treats “  Motor ” and “Motor” as the same item.':'Two different rules give the right answer. Octo-Arms asks for another example.');
    terminal(next?4:3,u,110,413,1120,504,38,3.8);
    circles(u,1310,481,next?1:2);
    opacity(ease((u-2.32)/.52),()=>{type(next?'1 rule fits':'2 rules fit',1538,866,67,next?ice:paper);});
  } else if(t<120){
    const pending=t>=112;u=t-(pending?112:105);
    chapter('Review','Scripted test approver   /   separate key',u,pending?'A second proposal waits.':'What if you say no?',pending?'The reviewer can inspect the proposed rule before deciding.':'The test approver declines the first request. The tool list stays unchanged.');
    terminal(pending?6:5,u,112,430,1120,450,40,3.2);
    opacity(ease((u-.6)/.6),()=>proofLabel(pending?'Wait':'11',pending?'PENDING':'TOOLS',u,false));
  } else if(t<135.5){
    let j=t<125?0:t<130.5?1:2;u=t-[120,125,130.5][j];
    chapter(['Discover','Run','Restart'][j],['Refresh tools/list','Fresh input   /   new parts','Persistence + removal'][j],u,
      ['Approval adds a tool.','A new list. The same rule.','Available after restart.'][j],
      ['The client refreshes its tool list on the running server.','Extra spaces disappear. Each distinct part appears once.','We run the tool again, remove it, then check the tool list.'][j]);
    terminal(7+j,u,109,416,1120,496,42,2.8);
    opacity(ease((u-.5)/.55),()=>proofLabel(['12','2','OK'][j],['TOOLS','ITEMS','VERIFIED'][j],u));
  } else if(t<145){
    u=t-135.5;
    sea(t);ribbon(t*.31,.41,705);
    if(t<140.3){
      mono('ROBOTICS FAIR     /     08:15',960,222,34,hot,'center');
      words('A club that remembers',960,435,145,u);
      words('where to meet.',960,601,145,u-.48);
      opacity(ease((u-1.12)/.51),()=>type('Even when the chat starts over.',960,825,56,slate,'Body'));
    } else {
      words('One readable rule.',960,340,141,u-4.8);
      ['trim','unique','checklist'].forEach((s,j)=>{
        const a=ease((u-5.1-.28*j)/.55);
        opacity(a,()=>{if(j)links(960+(j-1.68)*510,600,960+(j-1.32)*510,600,1,t*.8);
          pill(s,960+(j-1)*510,600+64*(1-a),346,j===2?co:paper,ink,39)});
      });
      opacity(ease((u-6)/.55),()=>mono('LOCAL JSON   /   NO GENERATED CODE IN A RECIPE',960,833,31,slate,'center'));
    }
  } else {
    u=t-145;sea(t);oct(t*.75,1477,548,1050+u*20,1,.18-.035*u,.7);
    const g=c.createLinearGradient(300,0,1360,0);g.addColorStop(0,ink);g.addColorStop(.59,'#080b12e5');g.addColorStop(1,'#080b1200');rect(0,0,1370,1080,g);
    mark(157,279,42,co,t*.25);type('Octo-Arms',112,456,188,paper,'Display','left',1050);type('One brain. Many arms.',120,627,68,slate,'Body','left');
    mono('ORIGINAL PROJECT   /   ÖMER · OOMER583',122,838,25,hot);
    mono('BRANCH + FILM   /   GAMERZARTIST WITH OPENAI CODEX',122,894,24,slate);
  }
}
