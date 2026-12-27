const assert=require('node:assert/strict'),S=require('../src/schema'),W=require('../src/world_gen'),G=require('../src/sim')
function experiment(wet,rules=[]){
 const sc=S.makeEmptyScene({id:'wetness',seed:11,duration:4})
 sc.materialEdits=[[300,220,'wood',140,wet,.75,.65,0,0]]
 sc.materialRules=rules
 assert(S.validateScene(sc).ok)
 G.resetCache()
 const f=G.evaluateAt(sc,W.generateWorld(11),1.0)
 return f.materials.overlayCells.find(c=>c.x===300&&c.y===220)
}
const wet=experiment(.92),dry=experiment(.05)
const mod=experiment(.92,[{id:'switch',when:{mat:'wood',minWet:.5},then:{setMat:'glass'},chance:1}])
console.log(wet,dry,mod)
assert(wet.hp>dry.hp&&dry.burning&&!wet.burning)
assert(wet.mat==='wood'&&mod.mat==='glass')
console.log('PASS single-variable wetness and custom rule')
