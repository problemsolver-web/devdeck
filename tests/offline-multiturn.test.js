'use strict';
const assert=require('node:assert');const test=require('node:test');
const loop=require('../src/agent-loop');const model=require('../benchmarks/rivals/lib/model');
const usage={promptTokens:1,completionTokens:1};
const T=(id,props={})=>({id,name:id,description:id,parameters:{type:'object',properties:props,required:Object.keys(props)}});
const tools=[T('pwd'),T('ls'),T('cd',{folder:{type:'string'}}),T('mkdir',{dir_name:{type:'string'}}),T('echo',{content:{type:'string'}}),T('calculator',{expression:{type:'string'}})];
async function run(script,maxSteps=4,mode='function-calling',msgs=[{role:'user',content:'task'}]){
 let i=0;const seen=[];
 const out=await loop.runAgentLoop({chat:async(messages)=>{const r=typeof script==='function'?script(messages,i):script[i];i++;return r;},
 execute:async(name,args)=>{seen.push(name);return {ok:true,data:name+' ok'};},tools,messages:msgs,mode,maxSteps,retryDelays:[1,1]});
 return {out,seen};
}
const call=(name,args={})=>({text:'',toolCalls:[{id:name+Math.random(),name,args}],usage});
const fin=(text='done')=>({text,toolCalls:[],usage});
const scenarios=[
 ['parallel batch one round',async()=>run([{text:'',toolCalls:[{id:'1',name:'ls',args:{}},{id:'2',name:'pwd',args:{}}],usage},fin()],1),r=>r.out.error===null&&r.seen.length===2],
 ['four sequential + final fits cap4',async()=>run([call('cd',{folder:'a'}),call('mkdir',{dir_name:'b'}),call('echo',{content:'x'}),call('ls'),fin()]),r=>r.out.error===null&&r.out.modelCalls===5],
 ['budget warning stops exploration',async()=>run((messages,i)=>{
   const warned=messages.some(m=>String(m.content).includes('Step budget:'));
   return warned?fin('finished'):call(['pwd','ls','cd'][i]||'ls',i===2?{folder:'a'}:{});
 }),r=>r.out.error===null&&r.out.interventions.some(x=>x.type==='budget-warning')],
 ['ls cd ls fresh',async()=>run([call('ls'),call('cd',{folder:'a'}),call('ls'),fin()]),r=>r.seen.join()==='ls,cd,ls'],
 ['unknown tool recovery',async()=>run([call('nope'),fin('recovered')]),r=>r.out.finalAnswer==='recovered'&&r.seen.length===0],
 ['zero-call turn',async()=>run([fin('no call needed')]),r=>r.out.error===null&&r.seen.length===0],
 ['history carries final into next turn',async()=>{
   const a=await run([call('cd',{folder:'a'}),fin('turn0 done')]);
   const hist=a.out.messages.slice(1).concat([{role:'user',content:'next'}]);
   return run([fin('turn1 done')],4,'function-calling',hist);
 },r=>r.out.messages.some(m=>m.content==='turn0 done')&&r.out.finalAnswer==='turn1 done'],
 ['json mode economical prompt + final',async()=>run([{text:'{"tool":"ls","args":{}}',toolCalls:[],usage},{text:'{"final":"json done"}',toolCalls:[],usage}],4,'json'),r=>r.out.finalAnswer==='json done'&&/exploratory/.test(loop.JSON_SYSTEM)],
 ['repeat breaker bounds loop',async()=>run([call('calculator',{expression:'1+1'}),call('calculator',{expression:'1+1'}),call('calculator',{expression:'1+1'})],6),r=>r.out.breakerTripped===true&&r.seen.length===1],
 ['prompt forbids redundant exploration',async()=>run([fin()]),r=>/batch independent/.test(loop.FC_SYSTEM)&&/exploratory/.test(loop.FC_SYSTEM)&&r.out.error===null],
];
for(const [name,fn,check] of scenarios) test('offline multi-turn mock: '+name,async()=>{const r=await fn();assert.ok(check(r),JSON.stringify(r.out));});
test('schema fuzz: compress+sanitize preserve semantics, never crash (seeded 500)',()=>{
 let seed=42;const rnd=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648;};
 const types=['string','number','integer','boolean','array','object'];
 function schema(depth){
  const t=types[Math.floor(rnd()*types.length)];const s={type:t,description:'x'.repeat(300)};
  if(rnd()<.4)s.default=t==='string'?'d':t==='boolean'?true:1;
  if(rnd()<.3)s.enum=['a','b'];
  if(t==='array')s.items=depth<3?schema(depth+1):{type:'string'};
  if(t==='object'){s.properties={a:depth<3?schema(depth+1):{type:'string'},b:{anyOf:[{type:'string'},{type:'number',default:2}]}};s.required=['a'];s.additionalProperties={type:'boolean'};}
  if(rnd()<.2)s.anyOf=[{type:'string'},{properties:{z:{type:'integer'}},required:['z']}];
  return s;
 }
 for(let i=0;i<500;i++){
  const params={type:'object',properties:{p:schema(0)},required:['p']};
  const c=loop.compressSchemas([{id:'f',name:'f',description:'d'.repeat(300),parameters:params}])[0];
  assert.deepEqual(c.parameters.required,['p']);
  const s=model.sanitizeFunctionParameters(c.parameters,true);
  assert.equal(s.type,'object');
  const walk=n=>{if(!n||typeof n!=='object'||Array.isArray(n))return;assert.ok(n.type,'every schema node typed');if(n.properties)Object.values(n.properties).forEach(walk);if(n.items)(Array.isArray(n.items)?n.items:[n.items]).forEach(walk);['anyOf','oneOf','allOf'].forEach(k=>(n[k]||[]).forEach(walk));if(n.additionalProperties&&typeof n.additionalProperties==='object')walk(n.additionalProperties);};
  walk(s);
 }
 const c=loop.compressSchemas([{id:'f',name:'f',description:'d',parameters:{type:'object',properties:{x:{type:'string',default:'keep',format:'date'}},required:['x']}}])[0];
 assert.equal(c.parameters.properties.x.default,'keep');assert.equal(c.parameters.properties.x.format,'date');
});
