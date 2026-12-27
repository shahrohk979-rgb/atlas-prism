const R=require('../render.cjs'),assert=require('node:assert/strict'),fs=require('fs');
(async()=>{
 const {engine,studio}=await R.createEnvironment({width:1280,height:720,fps:24});
 assert.ok(engine.atlas.PrismFX && engine.atlas.PrismArch && engine.atlas.PrismArt);
 const counts={},fx=engine.atlas.PrismFX;
 engine.atlas.PrismFX={...fx};
 for(const key of Object.keys(fx)) if(key.startsWith('draw'))engine.atlas.PrismFX[key]=(...args)=>{counts[key]=(counts[key]||0)+1;return fx[key](...args)};
 const shots=require('../../Atlas/examples/premiere.json');
 for(const i of [0,1,4,5]){
  const shot=shots[i];studio.loadShot(shot);
  for(let n=0;n<15;n++)studio.renderAt(shot.start+n/8);
 }
 console.log('VFX in actual battle shots',counts);assert.ok((counts.drawImpact||0)>0);
 assert.ok((counts.drawSplash||0)>0);
 const images=[];
 for(const realm of ['tide','ember','star','tide']){
  studio.loadShot({...shots[3],realm});
  studio.renderAt(1);
  images.push(studio.encodePng());
 }
 assert.deepEqual(images[0],images[3]);assert.ok(new Set(images.map(b=>require("crypto").createHash("sha256").update(b).digest("hex"))).size===3);
 console.log('PASS same camera and tick, 3 distinct realms, returning to Tide restores identical pixels')
})().catch(e=>{console.error(String(e).slice(0,500));process.exit(1)})
