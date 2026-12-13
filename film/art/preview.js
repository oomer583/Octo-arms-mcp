'use strict';
const { createCanvas } = require('@napi-rs/canvas');
const fs = require('node:fs');
const {performance} = require('node:perf_hooks');
require('./octopus.js');
const [time='0', quality='1', progress='1', size='1100', out='view.png', repeat='1'] = process.argv.slice(2);
const n = +size;
const canvas = createCanvas(n,n);
const ctx = canvas.getContext('2d');
const times=[];
for (let i=0;i<+repeat;i++) {
  ctx.fillStyle='#080b12'; ctx.fillRect(0,0,n,n);
  const start=performance.now();
  drawOctopus(ctx,+time+i/30,{x:n/2,y:n/2,size:n,quality:+quality,progress:+progress});
  const middle=performance.now();
  ctx.getImageData(0,0,1,1);
  times.push([Math.round(middle-start),Math.round(performance.now()-start)]);
}
console.log('draw times ms [commands, total]',times);
fs.writeFileSync(out,canvas.toBuffer('image/png'));
