const assert=require('node:assert/strict'),S=require('../src/schema'),W=require('../src/world_gen'),G=require('../src/sim')
for(const count of [1,16]){
 const sc=S.makeEmptyScene({id:'test',seed:11,duration:6})
 sc.groups=[{id:'g',name:'Test',count,cols:4,spacing:1,formation:'block',startTime:0,speed:2,owner:1,order:'march',waypoints:[[300,220],[301,220]],unitStats:{hp:5,def:1,atk:1,morale:1}}]
 sc.impactPulses=[{id:'test',t:0.5,x:300,y:220,radius:10,strength:150,kind:'pulse'}]
 assert(S.validateScene(sc).ok)
 const w=W.generateWorld(11)
 G.resetCache()
 const frame=G.evaluateAt(sc,w,.7)
 const clusters=frame.events.filter(e=>e.type==='casualty_cluster')
 assert.equal(frame.counts.totalDead,count)
 assert.equal(frame.counts.casualtiesByCause.pulse,count)
 assert.equal(frame.deathTraces.reduce((n,e)=>n+e.count,0),count)
 assert.equal(clusters.reduce((n,e)=>n+e.count,0),count)
 assert(clusters.length<=count && (count===1||clusters.length<count))
 assert.equal(G.evaluateAt(sc,w,.25).counts.totalDead,0)
 console.log('PASS casualties',count,'traces',frame.deathTraces.length,'aggregates',clusters.map(e=>e.count))
}
