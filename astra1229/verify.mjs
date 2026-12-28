import assert from 'node:assert/strict'
import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'))
const rows=['|步骤|窗口|本步发出的条件（任一用逗号，组间用 &，! 排除，~ 相近）|返回样例 ID|焦点|展开高度 px|','|---|---|---|---|---|---|']
let total=0,calls=0
for(const sub of ['','extra/']){
 const load=dir=>{
  const log=read(dir+'/'+sub+'steps.json')
  assert(!log.some(e=>e[0]==='error'||e[1]?.includes?.('no reply for')))
  return log.filter(x=>x.label)
 }
 const a=load('base'),b=load('trial')
 assert.equal(a.length,b.length)
 for(let i=0;i<a.length;i++){
  const x=a[i],y=b[i]
  for(const k of ['label','size','focus','aria','buttons','bar','events'])assert.deepEqual(x[k],y[k],x.label+' '+k)
  total++
  const req=[],ids=[]
  for(const e of x.events){
   calls++
   assert.equal(e.args.safeMode,true)
   if(e.name!=='browse')continue
   const q=e.args.query
   assert.equal(q.scope.kind,'all')
   req.push(q.conditions.conditions.map(c=>(c.negate?'!':'')+'('+c.any.map(t=>{
    assert.equal(t.kind,'tag')
    assert.match(t.tag.id,/^t([1-9]|1[0-57])$/)
    for(const s of t.similar)assert.equal(s.tag.id,'t16')
    return t.tag.id.slice(1)+(t.similar.length?'~16':'')
   }).join(',')+')').join(' & ')||'全部')
   ids.push(e.result.map(id=>id.split('-')[0].slice(1)).join(' ')||'∅')
  }
  rows.push('|'+[sub+x.label,x.size.join('×'),req.join(' → ')||(x.events.length?'仅解析':'无'),ids.join(' → '),x.focus.trim(),[x,y].map(z=>z.box[0]?.height||'–').join(' / ')].join('|')+'|')
 }
 const event=(name,cmd='browse')=>a.find(x=>x.label===name).events.filter(e=>e.name===cmd).at(-1)
 const result=name=>event(name).result.map(id=>Number(id.split('-')[0].slice(1)))
 const inp=name=>event(name,'resolve').args.input
 if(!sub){
  const A=Array.from({length:12},(_,i)=>'t'+(i+1)),B=['t1','t2','t17']
  const groups=name=>inp(name).conditions.map(c=>c.any.map(t=>t.id))
  assert.deepEqual(groups('both'),[A,B])
  assert.deepEqual(groups('onlyB'),[B])
  assert.deepEqual(groups('sharedRemoved'),[B.slice(1),A.slice(1)])
  assert.deepEqual(groups('negative'),[A,B,['t15'],['t14']])
  assert.deepEqual(inp('negative').conditions.map(c=>c.negate),[false,false,false,true])
  assert.deepEqual(groups('or'),[['t13','t14']])
  assert.deepEqual(result('both'),[1,2,3,16,17,21,22,23,24])
  assert.deepEqual(result('BA'),result('both'))
  assert.deepEqual(result('negative'),[21])
  assert.equal(inp('exact').exact,true)
  assert.deepEqual(inp('exact').conditions,inp('single').conditions)
  assert.deepEqual(result('approx').filter(id=>!result('exact').includes(id)),[16,17])
  assert.deepEqual(result('exclude'),[14,15,18,19,20])
  for(const label of ['restore','approx','keyAny','include'])assert.deepEqual(result(label),result('single'))
  for(const label of ['desktop','mixed','narrow','narrowBack','foldBack','ctrlF','pair','outside','night','dark','exactOpen','excludedOpen','return','undo']) assert.equal(a.find(r=>r.label===label).events.length,0)
  for(const [k,v] of Object.entries({desktop:'含相近标签',mixed:'各条件需同时符合',excludedOpen:'也排除相近标签',exactOpen:'精确查找',night:'Match all conditions',pair:'2 项任一'}))assert(b.find(r=>r.label===k).popup.includes(v))
 }else{
  assert.deepEqual(event('resolving','pending').args,event('recovered','resolve').args)
  assert.deepEqual(result('contradiction'),[])
  assert.deepEqual(result('removePositive'),result('negativeA'))
  assert.equal(a.find(x=>x.label==='double').buttons[0][1],'false')
 }
}
const summary=total+' 个步骤，'+calls+' 次查找相关 IPC 记录。逐步比较原版与原型的入参、回包、焦点类型和名称、窗口、顶栏文字、分组按下状态。'
console.log(summary)
fs.writeFileSync('evidence.md','# 查找记录\n\n'+summary+'\n\n高度按原版 / 原型。无请求沿用之前的结果，换页后从全部开始。只列样例编号，完整值见 steps.json。\n\n'+rows.join('\n')+'\n')
