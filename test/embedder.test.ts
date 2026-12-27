import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createEmbedderLoader,getEmbedder,DEFAULT_MODEL,KNOWN_MODELS } from '../src/embedder.ts';
import * as publicApi from '../src/index.ts';
function env(t:TestContext,values:Record<string,string|undefined>){const prev:Record<string,string|undefined>={};for(const [k,v] of Object.entries(values)){prev[k]=process.env[k];if(v===undefined)delete process.env[k];else process.env[k]=v;}t.after(()=>{for(const [k,v] of Object.entries(prev)){if(v===undefined)delete process.env[k];else process.env[k]=v;}});}
test('typed deterministic hash embedder never imports optional model provider',async t=>{
 env(t,{PLANTOOL_EMBEDDER:'hash'});
 let imports=0;const loader=createEmbedderLoader(async()=>{imports++;throw new Error('must not import');});
 const a=await loader(),b=await getEmbedder();assert.equal(publicApi.getEmbedder,getEmbedder);assert.equal(a.id,'hash-trigram-64');assert.equal(a.dim,64);assert.deepEqual(await a.embed(['Hello','world']),await b.embed(['hello','world']));assert.equal(imports,0);
});
test('optional provider adapter preserves fingerprint and roles, batches and coalesces load',async t=>{
 env(t,{PLANTOOL_EMBEDDER:undefined,PLANTOOL_OFFLINE:'1',PLANTOOL_EMBED_MODEL:undefined,PLANTOOL_HOME:'/tmp/plantool-embedder-mock'});
 const calls:Array<[string,string,unknown]|[string[],unknown]>=[],provider={env:{version:'testversion',allowRemoteModels:true},async pipeline(task:string,model:string,opts:unknown){calls.push([task,model,opts]);return async (texts:string[],opts:unknown)=>{calls.push([texts,opts]);return {tolist:()=>texts.map(()=>[1,2,3])};};}};
 let imports=0;const loader=createEmbedderLoader(async()=>{imports++;return provider;});
 const [a,b]=await Promise.all([loader(),loader()]);assert.equal(a,b);assert.equal(imports,1);assert.equal(provider.env.allowRemoteModels,false);
 assert.equal(a.id,createHash('sha256').update(JSON.stringify({model:DEFAULT_MODEL,version:'testversion',...KNOWN_MODELS[DEFAULT_MODEL],dim:3})).digest('hex').slice(0,16));
 assert.deepEqual(calls[0],['feature-extraction',DEFAULT_MODEL,{dtype:'q8'}]);assert.deepEqual(calls[1][0],['probe']);
 const result=await a.embed(Array.from({length:17},(_,i)=>'text '+i));assert.equal(result.length,17);assert.deepEqual(result[0],new Float32Array([1,2,3]));assert.equal(calls[2][0].length,16);assert.equal(calls[2][0][0],'passage: text 0');assert.deepEqual(calls[3][0],['passage: text 16']);await a.embed(['question'],{query:true});assert.deepEqual(calls[4][0],['query: question']);
});
test('optional provider failures are recoverable and invalid vectors cannot enter cache',async t=>{
 env(t,{PLANTOOL_EMBEDDER:undefined,PLANTOOL_OFFLINE:'1'});
 let imports=0;const loader=createEmbedderLoader(async()=>{if(++imports===1)throw new Error('not installed');return {env:{},async pipeline(){return async (texts:string[])=>({tolist:()=>texts.map(x=>x==='probe'?[1,2]:[NaN])});}};});
 await assert.rejects(loader(),{code:'SEMANTIC_UNAVAILABLE'});const a=await loader();assert.equal(imports,2);await assert.rejects(a.embed(['invalid']),{code:'SEMANTIC_UNAVAILABLE'});
 const invalid=createEmbedderLoader(async()=>({env:{},pipeline:async()=>async()=>({tolist:()=>[]})}));await assert.rejects(invalid(),{code:'SEMANTIC_UNAVAILABLE'});
});
