import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { items, json, labels, one, parse } from '../src/cli-arguments.ts';

test('typed lexical CLI preserves historical switch names, repeated values, aliases and dual-mode files',()=>{
  const parsed=parse(['thing','--blocked-by','A,B','--blocked_by','C','--dry-run','--include-finished','--files','a.ts,b.ts','--files','c.ts','--force','--limit','-1','--no-evaluation','end']);
  assert.deepEqual(parsed.positional,['thing','end']);
  assert.deepEqual({...parsed.opts},{blocked_by:['A,B','C'],'dry-run':true,'include-finished':true,files:['a.ts,b.ts','c.ts'],force:true,limit:'-1','no-evaluation':true});
  assert.deepEqual(labels(parsed.opts.files),['a.ts','b.ts','c.ts']);
  assert.deepEqual({...parse(['--files','--format','json']).opts},{files:true,format:'json'});
  assert.equal(parse(['--files']).opts.files,true);
  assert.deepEqual({...parse(['--files','--files','b.ts']).opts},{files:[true,'b.ts']});
  assert.equal(one(parsed.opts.blocked_by),'C');
  assert.deepEqual(items(['Sentence, with comma; Second',' Third ; ']),['Sentence, with comma','Second','Third']);
  assert.equal(labels(undefined),undefined);
  assert.equal(one(undefined),undefined);
  assert.deepEqual(labels(',, '),[]);
  assert.deepEqual(json('{"type":"integer"}','--schema'),{type:'integer'});
  assert.equal(json('integer','--schema'),'integer');
  assert.equal(json('false','--schema'),false);
  assert.throws(()=>json('{invalid','--schema'),/--schema is not valid JSON/);
  assert.throws(()=>json(undefined,'--schema'),/Missing --schema/);
  assert.throws(()=>parse(['--title']),/Missing value for --title/);
});

test('arbitrary option names do not inherit Object.prototype or alter it',()=>{
  const empty=parse([]).opts;
  assert.equal(empty.constructor,undefined);
  assert.equal(empty.toString,undefined);
  assert.equal(empty.__proto__,undefined);
  const result=parse(['--constructor','one','--constructor','two','--__proto__','value','--toString','text']).opts;
  assert.equal(Object.getPrototypeOf(result),null);
  assert.deepEqual(result.constructor,['one','two']);
  assert.equal(result.__proto__,'value');
  assert.equal(result.toString,'text');
  assert.equal(Object.getPrototypeOf({}),Object.prototype);
});

test('actual Deno CLI preserves list metadata, aliases, boolean flags and usage errors',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'cli arguments '));
  t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  const bin=fileURLToPath(new URL('../bin/plantool.ts',import.meta.url));
  const run=(...args:string[])=>spawnSync(process.execPath,['run','--no-config','--no-lock','--no-npm','--no-remote','--allow-read','--allow-write','--allow-env','--allow-sys','--allow-run=git',bin,...args],{cwd,encoding:'utf8',env:{...process.env,PLANTOOL_NO_REGISTER:'1',PLANTOOL_SIMILAR:'off'}});
  const ok=(...args:string[])=>{const r=run(...args);assert.equal(r.status,0,r.stderr);return r;};
  ok('init','--name','Arguments','--key','ARG');
  ok('ticket','create','--title','First');
  ok('ticket','create','--title','Second','--why','old','--why','new','--description','test','--accept','First, with comma; second','--accept','third','--labels','a,b','--labels','c','--files','src/a.ts','--files','src/b.ts','--blocked_by','ARG-1','--evaluation','--no-evaluation');
  const ticket=JSON.parse(ok('ticket','show','ARG-2','--format','json').stdout);
  assert.equal(ticket.why,'new');
  assert.deepEqual(ticket.acceptance.map((a:{text:string})=>a.text),['First, with comma','second','third']);
  assert.deepEqual(ticket.labels,['a','b','c']);
  assert.deepEqual(ticket.files,['src/a.ts','src/b.ts']);
  assert.equal(ticket.evaluation,false);
  assert.equal(JSON.parse(ok('relation','list','--format','json').stdout).length,1);
  const bad=run('ticket','create','--title');
  assert.equal(bad.status,2);assert.equal(bad.stdout,'');
  assert.deepEqual(JSON.parse(bad.stderr),{error:'Missing value for --title',code:'USAGE_ERROR',details:{}});
  assert.equal(JSON.parse(ok('ticket','list','--format','json').stdout).length,2);
});
