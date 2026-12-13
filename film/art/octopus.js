/*
 * Octo-Arms / Ink study
 * Parametric ink drawing, generated on the fly with the Canvas 2D API.
 * Every arm follows a separate articulated spine. Contour bands on the
 * mantle and eight arms describe the projected skin of the animal.
 */
(function (root) {
  'use strict';
  const {PI,cos,sin,sqrt,abs,min,max,floor,exp,atan2} = Math;
  const tau = 2 * PI;
  const sat = x => min(1,max(0,x));
  const smooth = x => (x=sat(x), x*x*(3-2*x));
  const mix = (a,b,t) => a+(b-a)*t;
  function hash(i) {
    i = Math.imul(i ^ (i >>> 16), 0x7feb352d);
    i = Math.imul(i ^ (i >>> 15), 0x846ca68b);
    return ((i ^ (i >>> 16)) >>> 0)/4294967296;
  }
  const colors = [
    '#100b12','#230d12','#410f10','#601311','#8e1a0d','#c3290d','#eb3911',
    '#ff5416','#ff7429','#ff9c42','#ffba76','#fee5c0'
  ];
  const shade = Array.from({length:256},(_,i)=>{
    const f = i/255*(colors.length-1), l = floor(f), h=min(l+1,colors.length-1);
    const channel = p => floor(mix(parseInt(colors[l].slice(p,p+2),16),parseInt(colors[h].slice(p,p+2),16),f-l)).toString(16).padStart(2,'0');
    return '#'+channel(1)+channel(3)+channel(5);
  });
  const fire = t => shade[floor(255*sat(t))];
  const spines = [
    // radius, brightness, side of the cups, centerline as connected cubic curves
    [43,.67,1,[-15,-63, -109,12,-223,9,-302,-112, -383,-233,-478,-97,-413,-44, -377,-14,-350,-56,-372,-78, -387,-92,-401,-72,-387,-64]],
    [38,.73,-1,[48,-72, 153,-71,142,-198,197,-246, 261,-300,346,-275,310,-377, 291,-434,215,-409,231,-358, 241,-326,282,-354,260,-370]],
    [49,.93,1,[-55,-68, -218,-68,-145,146,-340,77, -451,37,-508,158,-399,186, -297,213,-334,266,-284,269, -239,271,-233,226,-259,221, -286,212,-291,248,-271,244]],
    [48,.85,-1,[28,-49, 164,48,277,-12,296,-112, 327,-278,488,-205,455,-103, 425,-14,340,-76,368,-124, 382,-146,420,-123,396,-105]],
    [38,.64,1,[-17,-34, 29,109,-180,174,-99,295, -32,391,-169,402,-168,444, -168,477,-115,466,-131,442]],
    [56,1,-1,[-50,-96, -125,-6,-108,126,-251,164, -457,218,-335,440,-235,367, -201,343,-215,296,-249,311, -272,322,-258,350,-242,339]],
    [53,1,1,[54,-85, 157,-59,184,153,331,84, 479,15,504,211,394,215, 302,219,264,140,348,142, 396,142,374,187,351,169]],
    [65,1.05,1,[4,-104, -59,70,122,79,93,215, 57,387,240,417,267,296, 282,231,185,205,169,262, 157,302,211,322,221,285, 227,269,210,259,203,275]]
  ];
  // Dense lookup in arc length keeps cup spacing steady across bends.
  function measure(stroke){
    let x=stroke[0],y=stroke[1],s=0;
    const path=[{x,y,s}];
    for(let i=0;i<stroke.length-2;i+=6){
      for(let j=1;j<=160;j++){
        const t=j/160,u=1-t,at=k=>u*u*u*stroke[i+k]+3*u*u*t*stroke[i+k+2]+3*u*t*t*stroke[i+k+4]+t*t*t*stroke[i+k+6];
        const a=at(0),b=at(1);
        s+=Math.hypot(x-a,y-b); x=a;y=b;
        path.push({x,y,s});
      }
    }
    return {path,length:s};
  }
  const lengths=spines.map(a=>measure(a[3]));
  const sampleCache = new Map();
  function sample(id,count){
    const key = id*1000+count;
    if(sampleCache.has(key))return sampleCache.get(key);
    const {path,length}=lengths[id],points=[];
    for(let j=0,k=0;j<=count;j++){
      const r=j*length/count;
      while(k<path.length-2 && path[k+1].s<r)k++;
      const a=path[k],b=path[k+1],p=(r-a.s)/(b.s-a.s);
      points.push({x:mix(a.x,b.x,p),y:mix(a.y,b.y,p),s:j/count});
    }
    sampleCache.set(key,points);
    return points;
  }
  function arm(id,t,q){
    const [radius,brightness,side]=spines[id];
    const num=Math.floor(lengths[id].length/(q>.68?5:7.2));
    const phase=id*3.52;
    const line=sample(id,num).map(({x,y,s})=>{
      const a=smooth(s*2), b=smooth(s*2.4-1.27);
      const arc=.033*sin(t*.69+phase)+.014*cos(6*s-t*.94+phase);
      const dx=sin(phase+1.2*t-s*6.1)*(7+s*13)+sin(phase-t*.43+4*s)*6;
      const dy=cos(phase+1.08*t-s*6.9)*(5+s*8)+sin(phase+t*.37)*12;
      const u=(1-s);
      return {
        x:x*.972+a*(dx-y*arc)+b*4*cos(15*s+phase-1.9*t),
        y:y+a*(dy+x*arc)+b*3*sin(16*s+phase-1.6*t),
        r:.48+radius*Math.pow(u,1.57)*(1+.035*cos(38*s+phase-t*1.6)+.08*sin(4*PI*s+phase-t*.9)),
        s
      };
    });
    for(let j=0;j<line.length;j++){
      const o=line[j],a=line[max(0,j-1)],b=line[min(num,j+1)];
      const dx=b.x-a.x,dy=b.y-a.y,norm=sqrt(dx*dx+dy*dy)||1;
      o.nx=-dy/norm; o.ny=dx/norm;
      o.twist=side*(.84+.35*sin(phase+t*.74-o.s*13.7)+.18*cos(phase*2-t*1.08+o.s*17.7)+.61*(1-smooth(o.s*5)));
    }
    return {line,side,brightness,radius,num,id};
  }
  function mantle(t,q){
    const n=q>.68?76:48, line=[];
    for(let j=0;j<=n;j++){
      const s=j/n;
      const theta=s*PI*.785;
      const wave = cos(t*1.34+.2);
      const r=sin(theta)*(151+wave*5.2)*(1-.122*s)*(1-.12*smooth((s-.51)*2.5));
      const x=-146+133*smooth(s*.978)+9*sin(t*.68)*(1-s);
      const y=-271-cos(theta)*139+sin(t*1.1)*6*(1-s)+6*s*sin(PI*s);
      const tilt= .42*(1-s*.45)+.03*cos(t*.67);
      line.push({x,y,r,s,nx:1,ny:-tilt,twist:-.7+.28*sin(t*.69+2*s)});
    }
    return {line,side:-1,brightness:1.1,radius:153,num:n,id:9};
  }
  const at=(o,u,v=0)=>[o.x+o.nx*o.r*u+o.ny*v,o.y+o.ny*o.r*u-o.nx*v];
  function drawOctopus(ctx,t=0,options={}){
    const {x=0,y=0,size=1000,progress=1,angle=0,quality=1}=options;
    const k=sat(progress),q=sat(quality);
    if(k<=0 || size<=0) return;
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(angle+.025*sin(.57*t));
    ctx.scale(size/1000,size/1000);
    ctx.translate(0,6*sin(t*.86));
    ctx.lineJoin='round'; ctx.lineCap='round';
    const opacity=ctx.globalAlpha;
    const amount=smooth((k-.27)/.6);
    const opacityBody=opacity*amount;
    const arms=spines.map((_,i)=>arm(i,t,q)), dome=mantle(t,q);
    let seed=3;
    const rand=()=>hash(seed++);
    const stroke=(color,width,alpha=1)=>{
      ctx.strokeStyle=color;
      ctx.lineWidth=width;
      ctx.globalAlpha=opacityBody*alpha;
      ctx.stroke();
    };
    const fill=(color,alpha=1)=>{
      ctx.fillStyle=color;
      ctx.globalAlpha=opacityBody*alpha;
      ctx.fill();
    };
    const ellipse=(x,y,rx,ry,angle=0)=>{
      ctx.beginPath();ctx.ellipse(x,y,rx,ry,angle,0,tau);
    };
    function lineTo(o,u,v=0){
      ctx.lineTo(o.x+o.nx*o.r*u+o.ny*v,o.y+o.ny*o.r*u-o.nx*v);
    }
    function ribbon(points,low,high,amount=0){
      ctx.beginPath();
      for(let j=0;j<points.length;j++)lineTo(points[j],low-amount/(points[j].r+2));
      for(let j=points.length-1;j>=0;j--)lineTo(points[j],high+amount/(points[j].r+2));
      ctx.closePath();
    }
    function base({line,brightness,id}){
      const dome=id===9;
      ribbon(line,-1,1);
      // A vapor of bright ink at the silhouette, with the body opaque.
      if(q>.68) stroke('#fe3601',14,.044*brightness);
      stroke('#ff4811',5,.14*brightness);
      fill(fire(.088*brightness));
      const a=dome?-1:spines[id][2];
      const bands = [[-.99,.99,.145],[-.78,.94,.054],[-.1,.9,.136],[.34,.89,.23],[.56,.9,.37],[.72,.96,.49],[-.98,-.86,.24],[-.98,-.95,.54]];
      for(const [lo,hi,f] of bands){
        ribbon(line,lo*a,hi*a);
        fill(fire(f*brightness));
      }
    }
    function contours({line,brightness,id,side}){
      const body=id===9;
      const n=body?(q>.68?128:54):(q>.68?26:14);
      const p=id*4.1;
      for(let j=0;j<=n;j++){
        const theta=PI*j/n;
        const u0=cos(theta), extent=sin(theta);
        const z=rand();
        const h=(body?.07:.13)*mix(.65,1.35,rand());
        const intensity=(.24+.27*z+.27*(1-extent)+.14*u0)*brightness;
        const weight=(body?1.2:1.1)*(.48+.83*rand());
        ctx.beginPath();
        for(const o of line){
          const waviness= .69*sin(9*o.s+t*.55+p+theta*3.3)+.28*sin(28*o.s+p+theta*7.1-t*.42)+.13*cos(58*o.s+theta*8+p);
          const u=side*(u0+extent*h*waviness);
          lineTo(o,u,body?-11*(1-u*u):0);
        }
        stroke(fire(intensity),weight,body?.69:.86);
      }
      for(const edge of [-1,1]){
        ctx.beginPath();
        for(const o of line)lineTo(o,edge);
        stroke(fire(brightness*.69),1.28,.91);
      }
    }
    function rings({line,id,num,brightness}){
      const body=id===9;
      const step=q>.68?1:2;
      ctx.beginPath();
      for(let j=1;j<num-(body?0:5);j+=step){
        const o=line[j],s=body?-1:1;
        const w=body?.12:.29;
        ctx.moveTo(...at(o,-1));
        ctx.bezierCurveTo(...at(o,-.63,o.r*s*w),...at(o,.54,o.r*s*w),...at(o,1));
      }
      stroke(fire(.72*brightness),.72,body?.49:.38);
    }
    function spark({line,id,num,brightness}){
      const body=id===9;
      const n=body?(q>.68?2500:650):(q>.68?340:96);
      for(let g=0;g<3;g++){
        ctx.beginPath();
        const scale=g===2?2.35:g===1?1.5:.94;
        for(let i=0;i<n/(1+g);i++){
          const o=line[floor(rand()*num)],u=cos(rand()*PI)*(rand()<.13?1.07:1);
          const [x,y]=at(o,u);
          const r=scale*(.3+rand())*(body?1.2:.42+sqrt(o.r)*.085);
          ctx.rect(x,y,r,r);
        }
        fill(fire(brightness*(.89-.146*g)),.73);
      }
    }
    function suckers({line,id,num,side,brightness}){
      const backwards=side<0;
      let along=0;
      for(let j=2;j<num;j++){
        const o=line[j],b=line[j-1],r=o.r;
        along+=Math.hypot(o.x-b.x,o.y-b.y);
        if(along<r*.47+1.8 || r<(q>.68?3:6)) continue;
        along=0;
        const c=o.twist*side;
        for(let g=0;g<2;g++){
          const u=(c-.305*g)*side;
          if(abs(u)>1.045)continue;
          const [x,y]=at(o,u,(g-.5)*r*.278);
          const major=r*(g===0?.201:.181), minor=major*(.19+.89*sqrt(max(0,1-u*u)));
          const angle=atan2(o.ny,o.nx)+(backwards?-1:1)*.19;
          const hot=brightness*(.88-.19*g)*(.89+.11*cos(j*.6));
          ellipse(x,y,minor,major,angle);
          fill(fire(.085));
          stroke(fire(.87*hot),min(2.5,r*.096));
          if(major>2.15){
            ellipse(x,y,minor*.68,major*.68,angle);
            stroke(fire(.67*hot),min(1.15,r*.061));
            if(major>4){
              ellipse(x+o.nx*side*minor*.2,y+o.ny*side*minor*.2,minor*.33,major*.33,angle);
              fill(fire(.26));
              stroke(fire(.83*hot),.9);
              ctx.beginPath();
              ctx.ellipse(x,y,minor*.91,major*.91,angle,PI,PI*1.79);
              stroke(fire(.91*hot),1.8);
            }
          }
        }
      }
    }
    function skin(a){
      seed=a.id*40000+101;
      base(a); contours(a); rings(a); spark(a);
      if(a.id!==9) suckers(a);
    }
    function mask(){
      const g=ctx.createRadialGradient(-16,-121,21,-13,-121,148);
      g.addColorStop(0,'#310e0c');g.addColorStop(.39,'#58130d');g.addColorStop(.76,'rgba(67,16,14,.92)');g.addColorStop(1,'rgba(67,16,14,0)');
      ellipse(-13,-121,148,148); fill(g);
      seed=375;
      for(let i=0;i<113;i++){
        const f=i/112, a=f*2.53+.29;
        const x=-7+144*cos(a), y=-147+193*sin(a);
        ctx.beginPath();
        ctx.moveTo(-44+13*cos(a),-167);
        ctx.bezierCurveTo(31+120*cos(a),-145,14+72*cos(a),-84,x,y);
        const r=ctx.createLinearGradient(-15,-168,x,y);
        const color=fire(.14+.47*rand());
        r.addColorStop(0,color+'00'); r.addColorStop(.35,color); r.addColorStop(.60,color); r.addColorStop(1,color+'00');
        stroke(r,.64+rand()*.96);
      }
      for(let i=0;i<10;i++){
        ctx.beginPath();
        ctx.moveTo(-149+i*8,-154+i*4.4);
        ctx.bezierCurveTo(-114+i*4.8,-123+i*5.1,-44+i*6,-126+i*3,51+i*4.6,-123+i*4.91);
        stroke(fire(.52),.72,.5);
      }
      for(let i=0;i<850;i++){
        const a=rand()*tau,d=rand()*116.8;
        const r=rand()*1.97;
        ctx.globalAlpha=opacityBody*rand()*(1-d/129);
        ctx.fillStyle=fire(rand()*.5+.44);
        ctx.fillRect(-21+d*cos(a),-128+d*sin(a),r,r);
      }
    }
    function gill(){
      seed=5181;
      const g=ctx.createLinearGradient(-150,-200,-55,-129);
      g.addColorStop(0,'#20090d00');g.addColorStop(.67,'#260a0b');g.addColorStop(1,'#600e0600');
      ellipse(-97,-162,83,27,.55);fill(g);
      for(let i=0;i<21;i++){
        const f=i/20;
        ctx.beginPath();
        ctx.moveTo(-176+41*f,-216-4*f);
        ctx.bezierCurveTo(-134+13*f,-151+21*f,-99,-177+50*f,-38,-112+15*f);
        const c=fire(.13+.58*rand());
        const h=ctx.createLinearGradient(-170,-225,-38,-111);
        h.addColorStop(0,c+'00');h.addColorStop(.4,c);h.addColorStop(.66,c);h.addColorStop(1,c+'00');
        stroke(h,.56+rand()*1.52,.7);
      }
    }
    function eye(x,y,size,tilt){
      ctx.save();ctx.translate(x,y);ctx.scale(size,size);ctx.rotate(tilt);
      const g=ctx.createRadialGradient(-10,-13,15,0,0,57);
      g.addColorStop(0,'#ff7016');g.addColorStop(.61,'#b12008');g.addColorStop(1,'#3b0c09');
      ellipse(0,2,52,46);fill(g);
      seed=403;
      for(let j=0;j<24;j++){
        const a=j/24;
        ctx.beginPath();
        ctx.ellipse(2,8,34+28*a,29+28*a,.03,PI+.26-.07*rand(),2*PI-.23+.2*rand());
        stroke(fire(.31+.32*rand()+.18*(1-a)),.85+rand()*.78,.95);
      }
      for(let j=0;j<12;j++){
        ctx.beginPath();
        ctx.ellipse(-6,-6,40+1.5*j,32+j,.07,.21+rand()*.25,PI-.52-rand()*.61);
        stroke(fire(.27+rand()*.44),.68+rand());
      }
      ellipse(2,1,34,25);fill('#1b0c10');stroke('#ff8731',2);
      ellipse(4,0,27,22);fill('#ff7c19');stroke('#ffcd7c',1.4);
      for(let j=0;j<57;j++){
        const a=tau*j/57,b=.48+rand()*.33;
        ctx.beginPath();ctx.moveTo(4+cos(a)*27*b,sin(a)*22*b);ctx.lineTo(4+cos(a)*26,sin(a)*21);
        stroke(fire(.23+.28*rand()),1.44);
      }
      ellipse(4,1,19,14);fill('#ffcc73');
      ctx.beginPath();ctx.moveTo(-20,0);
      ctx.bezierCurveTo(-13,-8,-3,-5,3,-7);
      ctx.bezierCurveTo(15,-7,22,-10,29,-2);
      ctx.bezierCurveTo(23,9,16,6,6,7);
      ctx.bezierCurveTo(-3,8,-14,8,-20,0);
      fill('#130a0e');
      ellipse(15,-6,4,2.6,-.29);fill('#fff7dd');
      ellipse(8,-4,1.7,1.55);fill('#fff0c0');
      ctx.restore();
    }
    function emerge(){
      const list=[...arms,dome], step=q>.68?1500:630;
      seed=94721;
      for(let layer=0;layer<3;layer++){
        ctx.beginPath();
        const scatter=1-k;
        for(let i=0;i<step;i++){
          const a=list[floor(rand()*9)],o=a.line[floor(rand()*a.num)];
          const [x,y]=at(o,cos(rand()*PI));
          const p=1-smooth((k-rand()*.35)/.65);
          const r=1+p*(1.34*rand()+.3), f=(.61+rand()*1.31)*p;
          const dx=(x*cos(f)-y*sin(f))*r+163*p*sin(t+rand()*tau);
          const dy=(x*sin(f)+y*cos(f))*r+163*p*cos(t+rand()*tau);
          const dot=.7+1.42*rand()*(layer+1)/2;
          ctx.rect(dx,dy,dot,dot);
        }
        ctx.fillStyle=fire(.48+layer*.209);
        ctx.globalAlpha=opacity*smooth(k*5)*smooth(scatter*4);
        ctx.fill();
      }
    }
    if(amount>0){
      for(let i=0;i<5;i++) skin(arms[i]);
      skin(dome);
      skin(arms[5]); skin(arms[6]); skin(arms[7]);
      mask();gill();
      eye(9,-144,.77,-.08);
    }
    if(k<.999)emerge();
    ctx.restore();
  }
  root.drawOctopus=drawOctopus;
})(globalThis);
