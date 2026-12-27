import test, {type TestContext} from 'node:test';
import {present} from './typed-fixtures.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { initProject, openProject } from '../src/index.ts';
import { gitCommonDir } from '../src/shared-claims.ts';

const git = (cwd:string, ...args:string[]) => execFileSync('git', args, { cwd, stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).toString();
let hasGit = true; try { execFileSync('git', ['--version'], { stdio: 'pipe' }); } catch { hasGit = false; }

test('claims are shared between git worktrees of the same repository', { skip: !hasGit && 'git not installed' }, async t => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'plantool-wt-')); t.after(() => fs.rm(base, { recursive: true, force: true }));
  const home = path.join(base, 'plantool-home'); const previousHome = process.env.PLANTOOL_HOME; process.env.PLANTOOL_HOME = home;
  t.after(() => { if (previousHome === undefined) delete process.env.PLANTOOL_HOME; else process.env.PLANTOOL_HOME = previousHome; });
  const main = path.join(base, 'main'); await fs.mkdir(main);
  git(main, 'init', '-q'); await initProject({ cwd: main });
  const p1 = await openProject({ cwd: main }); const ticket = await p1.tickets.create({ title: 'Shared work' }); const other = await p1.tickets.create({ title: 'Other work' });
  git(main, 'add', '-A'); git(main, 'commit', '-qm', 'plan');
  const wt = path.join(base, 'wt'); git(main, 'worktree', 'add', '-q', wt);
  assert.equal(await fs.realpath(present(await gitCommonDir(wt))), await fs.realpath(path.join(main, '.git')));
  const p2 = await openProject({ cwd: wt });
  await p1.claim(ticket.id, { agent: 'alice' });
  assert.ok(!(await p2.next({ limit: 10 })).some(r => r.id === ticket.id), 'claimed elsewhere is not offered');
  assert.ok((await p2.next({ limit: 10, includeSharedClaims: false })).some(r => r.id === ticket.id), 'committed-plan snapshot ignores machine-local shared claims');
  await assert.rejects(p2.claim(ticket.id, { agent: 'bob' }), e => e instanceof Error && 'code' in e && e.code === 'CONFLICT' && /another worktree/.test(e.message));
  await p2.claim(other.id, { agent: 'bob' });
  assert.ok(!(await p1.next({ limit: 10 })).some(r => r.id === other.id));
  await p1.release(ticket.id, { agent: 'alice' });
  await p2.claim(ticket.id, { agent: 'bob' });
  await p2.finish(ticket.id, { agent: 'bob' });
  const claimRoots = await fs.readdir(path.join(home, 'claims')); assert.equal(claimRoots.length, 1);
  const shared = JSON.parse(await fs.readFile(path.join(home, 'claims', claimRoots[0], 'claims.json'), 'utf8'));
  assert.deepEqual(Object.keys(shared.claims), [other.id]);
  await assert.rejects(fs.access(path.join(main, '.git', 'plantool')),{code:'ENOENT'});
  assert.equal(git(main, 'status', '--porcelain').includes('claims.json'), false);
});

test('registry serializes competing worktrees and fails closed on corrupt bytes or leases', { skip: !hasGit && 'git not installed' }, async t => {
  const {sharedClaim,sharedRelease,claimsElsewhere}=await import('../src/shared-claims.ts');
  const base=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-claim-integrity-')); t.after(()=>fs.rm(base,{recursive:true,force:true}));
  const home=path.join(base,'home');
  const previous=process.env.PLANTOOL_HOME; process.env.PLANTOOL_HOME=home;
  t.after(()=>{if(previous===undefined)delete process.env.PLANTOOL_HOME;else process.env.PLANTOOL_HOME=previous;});
  const main=path.join(base,'main');await fs.mkdir(main);git(main,'init','-q');
  await initProject({cwd:main});
  const p1=await openProject({cwd:main});
  const ticket=await p1.tickets.create({title:'Protected claim'});
  git(main,'add','-A');git(main,'commit','-qm','plan');
  const wt=path.join(base,'wt');git(main,'worktree','add','-q',wt);
  const p2=await openProject({cwd:wt});
  const now=Date.now(), lease=(agent:string)=>({agent,claimedAt:new Date(now).toISOString(),expiresAt:new Date(now+60000).toISOString()});
  const competing=await Promise.allSettled([sharedClaim(p1,ticket.id,lease('alice'),{now}),sharedClaim(p2,ticket.id,lease('bob'),{now})]);
  assert.equal(competing.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(present(competing.find(x=>x.status==='rejected')).reason.code,'CONFLICT');
  const claimDir=path.join(home,'claims',(await fs.readdir(path.join(home,'claims')))[0]);
  const file=path.join(claimDir,'claims.json'), good=await fs.readFile(file,'utf8');
  for(const corrupt of ['{',JSON.stringify({schemaVersion:2,claims:{}}),JSON.stringify({schemaVersion:1,claims:[]}),JSON.stringify({schemaVersion:1,claims:{[ticket.id]:{...lease('alice'),worktree:main,expiresAt:'invalid'}}})]){
    await fs.writeFile(file,corrupt);
    await assert.rejects(()=>claimsElsewhere(p1),{code:'STORAGE'});
    await assert.rejects(()=>sharedClaim(p1,ticket.id,lease('alice'),{force:true,now}),{code:'STORAGE'});
    await assert.rejects(()=>sharedRelease(p2,ticket.id,{force:true}),{code:'STORAGE'});
    assert.equal(await fs.readFile(file,'utf8'),corrupt,'invalid registry must never be overwritten');
    assert.ok((await p2.next({includeSharedClaims:false})).some(r=>r.id===ticket.id));
  }
  await fs.writeFile(file,good);
  const lock=path.join(claimDir,'claims.lock');await fs.mkdir(lock);
  await fs.utimes(lock,new Date(now-60000),new Date(now-60000));
  await assert.rejects(()=>sharedRelease(p1,ticket.id,{force:true}),{code:'CONFLICT'});
  assert.ok((await fs.stat(lock)).isDirectory(),'do not steal a possibly live old lock');
  assert.equal(await fs.readFile(file,'utf8'),good);
  await fs.rmdir(lock);
  await sharedRelease(p1,ticket.id,{force:true});
  assert.deepEqual(JSON.parse(await fs.readFile(file,'utf8')).claims,{});
});

test('disabled and non-Git registries do not create local coordination state', async t => {
  const {sharedClaim,sharedRelease,claimsElsewhere}=await import('../src/shared-claims.ts');
  const {uuidv7}=await import('../src/index.ts');
  const base=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-claim-disabled-')); t.after(()=>fs.rm(base,{recursive:true,force:true}));
  const prevHome=process.env.PLANTOOL_HOME, prevFlag=process.env.PLANTOOL_SHARED_CLAIMS;
  process.env.PLANTOOL_HOME=path.join(base,'home');
  t.after(()=>{if(prevHome===undefined)delete process.env.PLANTOOL_HOME;else process.env.PLANTOOL_HOME=prevHome;if(prevFlag===undefined)delete process.env.PLANTOOL_SHARED_CLAIMS;else process.env.PLANTOOL_SHARED_CLAIMS=prevFlag;});
  const p={root:base}, id=uuidv7(), now=Date.now(), a={agent:'agent',claimedAt:new Date(now).toISOString(),expiresAt:new Date(now+60000).toISOString()};
  // Some build sandboxes mount even /tmp inside a Git repository. Only test
  // the no-Git case when the fixture genuinely has no Git ancestor.
  if(await gitCommonDir(base)===null){
    assert.equal(await sharedClaim(p,id,a),null);
    assert.equal((await claimsElsewhere(p)).size,0);
  }
  process.env.PLANTOOL_SHARED_CLAIMS='0';
  await fs.writeFile(path.join(base,'.git'),'invalid gitfile');
  assert.equal(await sharedClaim(p,id,a),null);
  assert.equal((await claimsElsewhere(p)).size,0);
  await sharedRelease(p,id);
  await assert.rejects(fs.access(process.env.PLANTOOL_HOME),{code:'ENOENT'});
});

test('workflow enforces shared lease ownership and restores only a proven failed reservation', { skip: !hasGit && 'git not installed' }, async t=>{
  const {claimsElsewhere}=await import('../src/shared-claims.ts');
  const base=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-claim-owner-'));t.after(()=>fs.rm(base,{recursive:true,force:true}));
  const home=path.join(base,'home'), previous=process.env.PLANTOOL_HOME;process.env.PLANTOOL_HOME=home;
  t.after(()=>{if(previous===undefined)delete process.env.PLANTOOL_HOME;else process.env.PLANTOOL_HOME=previous;});
  const main=path.join(base,'main');await fs.mkdir(main);git(main,'init','-q');
  await initProject({cwd:main});
  const p1=await openProject({cwd:main}), ticket=await p1.tickets.create({title:'Owner'}), uncertain=await p1.tickets.create({title:'Uncertain write'});
  git(main,'add','-A');git(main,'commit','-qm','plan');
  const wt=path.join(base,'wt');git(main,'worktree','add','-q',wt);
  const p2=await openProject({cwd:wt});
  const alice=await p1.claim(ticket.id,{agent:'alice'});
  await assert.rejects(()=>p2.finish(ticket.id,{agent:'bob'}),{code:'CONFLICT'});
  await assert.rejects(()=>p2.release(ticket.id,{agent:'bob'}),{code:'CONFLICT'});
  assert.equal((await p2.tickets.get(ticket.id)).status,'todo');
  const before=await claimsElsewhere(p2);
  const update=p2.tickets.update;
  p2.tickets.update=async()=>{throw new Error('injected before write');};
  try {await assert.rejects(()=>p2.claim(ticket.id,{agent:'bob',force:true}),/injected before write/);}
  finally {p2.tickets.update=update;}
  assert.deepEqual(await claimsElsewhere(p2),before,'failed takeover restores exact prior lease');
  assert.equal(present((await p1.tickets.get(ticket.id)).assignee).agent,present(alice.assignee).agent);
  const bob=await p2.claim(ticket.id,{agent:'bob',force:true});
  await assert.rejects(()=>p1.finish(ticket.id,{agent:'alice'}),{code:'CONFLICT'});
  await assert.rejects(()=>p1.release(ticket.id,{agent:'alice'}),{code:'CONFLICT'});
  assert.equal((await p1.tickets.get(ticket.id)).status,'in_progress');
  assert.equal(present((await claimsElsewhere(p1)).get(ticket.id)).expiresAt,present(bob.assignee).expiresAt);
  await p2.finish(ticket.id,{agent:'bob'});
  assert.equal((await claimsElsewhere(p1)).has(ticket.id),false);
  // An error after a real ticket write must not erase the new reservation.
  p2.tickets.update=async(...args)=>{await update(...args);throw new Error('injected after write');};
  try {await assert.rejects(()=>p2.claim(uncertain.id,{agent:'bob'}),/injected after write/);}
  finally {p2.tickets.update=update;}
  assert.equal(present((await claimsElsewhere(p1)).get(uncertain.id)).agent,'bob');
  await assert.rejects(()=>p1.claim(uncertain.id,{agent:'alice'}),{code:'CONFLICT'});
  assert.equal(present((await p2.tickets.get(uncertain.id)).assignee).agent,'bob');
  await p2.release(uncertain.id,{agent:'bob'});
});
