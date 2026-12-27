/** Transparent animation strips. Each row uses the live PrismFX sampler. */
const {createCanvas}=require('@napi-rs/canvas'),fs=require('node:fs'),p=require('node:path');
const fx=require('../Atlas/src/prism_fx.js');
const grid=128, n=24, fps=24, rows=[
 ...['stone','wet','wood','steel','glass','molten'].map(surface=>({type:'hit_surface',surface})),
 ...['blade','bolt_impact','breach','splash_water','splash_lava','death_single','death_mass','fire'].map(type=>({type,count:type==='death_mass'?9:1}))
];
const out=p.join(__dirname,'..','Atlas','art');
const canvas=createCanvas(n*grid,rows.length*grid),ctx=canvas.getContext('2d');
rows.forEach((row,j)=>{
 let drawn=0;
 for(let i=0;i<n;i++) {
   const frame=createCanvas(grid,grid), f=frame.getContext('2d');
   const result=fx.sample(f,{...row,x:64,y:70,age:i/fps,maxAge:1,seed:73,pxScale:1,dirX:.9,dirY:-.35,realm:'tide'});
   if(result.draws)drawn++;
   ctx.drawImage(frame,i*grid,j*grid);
 }
 if(!drawn)throw Error('empty FX '+row.type);
});
fs.writeFileSync(p.join(out,'effects.png'),canvas.toBuffer('image/png'));
fs.writeFileSync(p.join(out,'effects.json'),JSON.stringify({grid,n,fps,pivot:[64,70],rows},null,2));
