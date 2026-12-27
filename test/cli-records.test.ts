import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const bin=fileURLToPath(new URL('../bin/plantool.js',import.meta.url));
function run(cwd:string,...args:string[]){return spawnSync(process.execPath,['run','--no-config','--no-lock','--no-npm','--no-remote','--allow-read','--allow-write','--allow-env','--allow-sys','--allow-run=git',bin,...args],{cwd,encoding:'utf8',env:{...process.env,PLANTOOL_NO_REGISTER:'1',PLANTOOL_SIMILAR:'off',PLANTOOL_AGENT:'Dot'}});}
function ok(cwd:string,...args:string[]){const result=run(cwd,...args);assert.equal(result.status,0,result.stderr);return result;}
test('typed record commands support document CRUD, comments, and exact relationship removal by keys or UUID',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'cli records '));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  ok(cwd,'init','--name','Records','--key','REC');
  const first=JSON.parse(ok(cwd,'ticket','create','--title','First','--format','json').stdout);
  const second=JSON.parse(ok(cwd,'ticket','create','--title','Second','--format','json').stdout);
  for(const kind of ['goal','plan','decision']){
    const d=JSON.parse(ok(cwd,kind,'create','--title','Document','--body','line one\nline two','--links',first.id,'--format','json').stdout);
    assert.deepEqual(d.links,[first.id]);
    assert.match(ok(cwd,kind,'show',d.id).stdout,/line one\nline two/);
    const listed=JSON.parse(ok(cwd,kind,'list','--format','json').stdout);assert.equal(listed.length,1);assert.equal('body' in listed[0],false);
    const updated=JSON.parse(ok(cwd,kind,'update',d.id,'--body','revised','--format','json').stdout);assert.equal(updated.changed,true);assert.equal(updated.body,'revised\n');
    assert.equal(ok(cwd,kind,'update',d.id,'--body','revised\n').stdout,'No changes.\n');
  }
  const note=JSON.parse(ok(cwd,'comment','add','REC-1','a note','--format','json').stdout);assert.equal(note.author,'Dot');assert.equal(note.ticketId,first.id);
  assert.match(ok(cwd,'comment','list','REC-1').stdout,/Dot · .*\n  a note/);
  ok(cwd,'relation','add','REC-1','REC-2','blocks');
  ok(cwd,'relation','add','REC-1','REC-2','relates_to');
  const linked=()=>JSON.parse(ok(cwd,'relation','list','--format','json').stdout);
  assert.equal(linked().length,2);
  assert.match(ok(cwd,'relation','remove','REC-1','REC-2','blocks').stdout,/Removed relationship/);
  assert.equal(linked().length,1);assert.equal(linked()[0].type,'relates_to');
  assert.match(ok(cwd,'relation','remove',first.id,second.id,'relates_to').stdout,/Removed relationship/);
  assert.deepEqual(linked(),[]);
  ok(cwd,'relation','add','REC-1','REC-2','blocks');ok(cwd,'relation','remove',linked()[0].id);assert.deepEqual(linked(),[]);
  const invalid=run(cwd,'relation','add','REC-1','REC-2','invalid');assert.equal(invalid.status,1);assert.equal(JSON.parse(invalid.stderr).code,'VALIDATION');assert.deepEqual(linked(),[]);
});
