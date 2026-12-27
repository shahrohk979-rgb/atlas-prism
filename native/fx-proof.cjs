/** Two slow motion contact sheets for visual QA. Pipe stdout to FFmpeg as raw RGBA 1280x720 at 24 fps. */
const {createCanvas,loadImage}=require('@napi-rs/canvas'),path=require('node:path');
(async()=>{
const sheet=await loadImage(path.join(__dirname,'../Atlas/art/effects.png'));
const canvas=createCanvas(1280,720),c=canvas.getContext('2d');c.imageSmoothingEnabled=false;
function label(s,x,y,font,color){c.font='bold '+font+'px DejaVu Sans';c.fillStyle=color;c.fillText(s,x,y)}
for(let page=0;page<2;page++)for(let t=0;t<72;t++){
 const source=Math.floor(t/3);
 c.fillStyle='#10121d';c.fillRect(0,0,1280,720);
 label('ATLAS    /    PRISM',48,55,19,'#65e6ca');
 label(page?'IMPACT   &   AFTERMATH':'ONE HIT   /   SIX SURFACES',48,101,30,'#f4f4ef');
 label('SLOW MOTION     × 0.33',948,55,18,'#96b4bd');
 for(let j=0;j<6;j++){
  let x=48+j%3*400,y=140+Math.floor(j/3)*258;
  c.fillStyle='#1c2130';c.fillRect(x,y,380,240);
  c.fillStyle='#34394a';c.fillRect(x+50,y+129,280,2);c.fillRect(x+189,y+53,2,151);
  let row=page?[6,7,8,11,12,10][j]:j;
  c.save();c.beginPath();c.rect(x,y,380,210);c.clip();
  c.drawImage(sheet,source*128+32,row*128+42,64,52,x+30,y-10,320,260);c.restore();
  label((page?['BLADE','BOLT','BREACH','SINGLE','GROUP','LAVA']:['STONE','WATER','WOOD','STEEL','GLASS','MOLTEN'])[j],x+17,y+222,17,'#d7dfe2');
 }
 for(let i=0;i<24;i++){c.fillStyle=i<=source?'#65e6ca':'#34394a';c.fillRect(48+50*i,673,31,6)}
 if(!process.stdout.write(Buffer.from(c.getImageData(0,0,1280,720).data)))await new Promise(ok=>process.stdout.once('drain',ok));
}
})()
