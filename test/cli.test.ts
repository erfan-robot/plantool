import test from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.PLANTOOL_HOME ??= mkdtempSync(join(tmpdir(), 'plantool-home-'));

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),cli=path.join(root,'bin','plantool.ts');
function run(cwd:string,...args:string[]){return spawnSync(process.execPath,[cli,...args],{cwd,encoding:'utf8'});}
test('CLI init, create, tree, JSON and validation work from a path with spaces',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plan '));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  assert.equal(run(cwd,'init','--name','CLI test').status,0);
  const created=run(cwd,'ticket','create','--title','Root task');assert.equal(created.status,0,created.stderr);const id=/ticket (?:[A-Z][A-Z0-9]*-\d+ )?([0-9a-f-]{36})/.exec(created.stdout)?.[1];assert.ok(id);
  const child=run(cwd,'ticket','create','--title','Nested','--parent',id);assert.equal(child.status,0,child.stderr);
  const json=run(cwd,'tree','--format','json');assert.equal(json.status,0,json.stderr);assert.equal(JSON.parse(json.stdout).length,2);
  assert.equal(run(cwd,'validate').status,0);
});

test('existing projects can add in_planning without changing existing tickets', async t => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'plantool status ')); t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  const env = { ...process.env, PLANTOOL_NO_REGISTER: '1', PLANTOOL_SIMILAR: 'off' };
  const cli = (...args:string[]) => spawnSync(process.execPath, [path.join(root, 'bin', 'plantool.ts'), ...args], { cwd, env, encoding: 'utf8' });
  assert.equal(cli('init', '--name', 'Status test', '--key', 'STA').status, 0);
  const existing = cli('ticket', 'create', '--title', 'Existing'); assert.equal(existing.status, 0, existing.stderr);
  const configPath = path.join(cwd, '.plan', 'config.json');
  const config = JSON.parse(await fs.readFile(configPath, 'utf8')); config.statuses = config.statuses.filter((status:string) => status !== 'in_planning');
  await fs.writeFile(configPath, JSON.stringify(config, null, 2) + '\n');
  const added = cli('status', 'add', 'in_planning'); assert.equal(added.status, 0, added.stderr); assert.match(added.stdout, /Added status in_planning/);
  assert.deepEqual(JSON.parse(cli('status', 'list', '--format', 'json').stdout), ['todo', 'in_planning', 'in_progress', 'done', 'cancelled']);
  assert.equal(JSON.parse(cli('ticket', 'show', 'STA-1', '--format', 'json').stdout).status, 'todo');
  const feature = cli('ticket', 'create', '--kind', 'feature', '--title', 'New feature'); assert.equal(feature.status, 0, feature.stderr);
  assert.equal(JSON.parse(cli('ticket', 'show', 'STA-2', '--format', 'json').stdout).status, 'in_planning');
});

test('ticket create points at possibly related tickets by title', async t => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'plantool related ')); t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  const bin = path.resolve('bin/plantool.ts'); const env = { ...process.env, PLANTOOL_NO_REGISTER: '1' };
  const cli = (...a:string[]) => spawnSync(process.execPath, [bin, ...a], { cwd, env, encoding: 'utf8' });
  assert.equal(cli('init', '--name', 'shop').status, 0);
  for (const flag of ['--version', '-v', 'version']) assert.match(cli(flag).stdout, /^@mmilad\/plantool \d+\.\d+\.\d+\n$/);
  cli('ticket', 'create', '--title', 'Trade offer flow');
  const related = cli('ticket', 'create', '--title', 'Trade offer flow review');
  assert.match(related.stderr, /Possibly related: SHOP-1\b/);
  const unrelated = cli('ticket', 'create', '--title', 'Accounts settings page');
  assert.doesNotMatch(unrelated.stderr, /Possibly related/);
  // the blueprint of the kind says what is still expected; a complete ticket gets no hint
  assert.match(unrelated.stderr, /Expected for a task, still empty: description \(--description\), why \(--why\), acceptance/);
  const complete = cli('ticket', 'create', '--title', 'Printer queue', '--description', 'Labels wait in a queue until the printer is free.', '--todo', 'Add the queue;Show its length', '--why', 'Orders need labels', '--accept', 'A label prints');
  assert.equal(complete.stderr.trim(), '');
  assert.match(cli('blueprint', 'status', 'SHOP-3').stdout, /○ why/);
  // a ticket reads as a document: blueprint sections in order, missing ones named
  assert.match(cli('ticket', 'todo', 'SHOP-4', '1').stdout, /\[x\] 1\. Add the queue/);
  const shown = cli('ticket', 'show', 'SHOP-4').stdout;
  assert.match(shown, /SHOP-4  Printer queue\ntask · todo\n\nDescription\n  Labels wait[^]*\nWhy\n  Orders need labels\n\nTo do\n  \[x\] 1\. Add the queue\n  \[ \] 2\. Show its length\n\nAcceptance criteria\n  \[ \] 1\. A label prints/);
  assert.match(cli('ticket', 'show', 'SHOP-3').stdout, /Why\n  \(missing\) /);
  assert.match(cli('blueprint', 'check').stdout, /SHOP-1 \(task\)/);
  // relations and the code plan are listed after the blueprint sections; JSON stays the raw ticket
  assert.equal(cli('component', 'add', '--kind', 'service', '--name', 'Queue').status, 0);
  assert.equal(cli('contract', 'set', 'Queue', '--input', '{"jobId":"string"}', '--output', '{"position":"integer"}').status, 0);
  assert.equal(cli('codeplan', 'add', 'SHOP-4', 'implements', 'Queue').status, 0);
  assert.equal(cli('codeplan', 'add', 'SHOP-1', 'consumes', 'Queue', '--requires', 'jobId').status, 0);
  assert.equal(cli('relation', 'add', 'SHOP-1', 'SHOP-4', 'blocks').status, 0);
  assert.equal(cli('relation', 'add', 'SHOP-3', 'SHOP-4', 'relates_to').status, 0);
  const linked = cli('ticket', 'show', 'SHOP-4').stdout;
  assert.match(linked, /\nRelations\n  blocked by\n    SHOP-1  Trade offer flow  \(todo\)\n/);
  assert.match(linked, /\n  relates to\n    SHOP-3  Accounts settings page  \(todo\)\n/);
  assert.match(linked, /\n\nCode plan\n  implements Queue \(service\)   plantool contract show Queue\n$/);
  const feeding = cli('ticket', 'show', 'SHOP-1').stdout;
  assert.match(feeding, /\n  blocks\n    SHOP-4  Printer queue  \(todo\)\n/);
  assert.match(feeding, /\n  consumes Queue \(service\)   plantool contract show Queue\n    requires jobId\n$/);
  assert.equal(JSON.parse(cli('ticket', 'show', 'SHOP-4', '--format', 'json').stdout).title, 'Printer queue');
});

test('ticket create and update link tickets with --blocked-by, --blocks and --relates', async t => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'plantool links '));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  const env = { ...process.env, PLANTOOL_NO_REGISTER: '1', PLANTOOL_SIMILAR: 'off' };
  const plantool = (...a:string[]) => spawnSync(process.execPath, [cli, ...a], { cwd, env, encoding: 'utf8' });
  const idOf = (key:string) => JSON.parse(plantool('ticket', 'show', key, '--format', 'json').stdout).id;
  const relations = () => JSON.parse(plantool('relation', 'list', '--format', 'json').stdout);
  const linked = (type:string, source:string, target:string) => relations().some((r:{type:string;sourceId:string;targetId:string}) => r.type === type && r.sourceId === source && r.targetId === target);
  assert.equal(plantool('init', '--name', 'links', '--key', 'LNK').status, 0);
  assert.equal(plantool('ticket', 'create', '--title', 'Base one').status, 0);
  assert.equal(plantool('ticket', 'create', '--title', 'Base two').status, 0);
  // create: --blocked-by X makes X the blocker, --relates links both ways in the stored direction
  const third = plantool('ticket', 'create', '--title', 'Third', '--blocked-by', 'LNK-1', '--relates', 'LNK-2');
  assert.equal(third.status, 0, third.stderr);
  assert.match(third.stderr, /--blocked-by LNK-1, --relates LNK-2/);
  assert.ok(linked('blocks', idOf('LNK-1'), idOf('LNK-3')));
  assert.ok(linked('relates_to', idOf('LNK-3'), idOf('LNK-2')));
  // create: --blocks X makes the new ticket the blocker
  assert.equal(plantool('ticket', 'create', '--title', 'Fourth', '--blocks', 'LNK-3').status, 0);
  assert.ok(linked('blocks', idOf('LNK-4'), idOf('LNK-3')));
  // update: new link is written, a repeated link is skipped without failing
  assert.equal(plantool('ticket', 'update', 'LNK-2', '--blocks', 'LNK-1').status, 0);
  assert.ok(linked('blocks', idOf('LNK-2'), idOf('LNK-1')));
  const again = plantool('ticket', 'update', 'LNK-2', '--blocks', 'LNK-1');
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stderr, /already linked/);
  // an unknown key exits non-zero and creates no ticket
  const before = JSON.parse(plantool('ticket', 'list', '--format', 'json').stdout).length;
  const ghost = plantool('ticket', 'create', '--title', 'Ghost', '--blocked-by', 'LNK-99');
  assert.notEqual(ghost.status, 0);
  assert.equal(JSON.parse(plantool('ticket', 'list', '--format', 'json').stdout).length, before);
  // a ticket listed in both --blocked-by and --blocks is refused
  assert.notEqual(plantool('ticket', 'create', '--title', 'Both', '--blocked-by', 'LNK-1', '--blocks', 'LNK-1').status, 0);
  // the usage text lists the flags
  const help = plantool('--help');
  assert.match(help.stdout + help.stderr, /--blocked-by KEYS/);
});

test('context prints one stderr line for a cut packet and keeps stdout as JSON', async t => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'plantool cut ')); t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  const env = { ...process.env, PLANTOOL_NO_REGISTER: '1' };
  const cliBin = path.resolve('bin/plantool.ts');
  const cli = (...a:string[]) => spawnSync(process.execPath, [cliBin, ...a], { cwd, encoding: 'utf8', env });
  assert.equal(cli('init', '--name', 'Cut test').status, 0);
  const made = cli('ticket', 'create', '--title', 'Long', '--description', 'x'.repeat(5000));
  assert.equal(made.status, 0, made.stderr);
  const key = /ticket ([A-Z][A-Z0-9]*-\d+) /.exec(made.stdout)?.[1];
  assert.ok(key, made.stdout);
  const tooSmall = cli('context', key, '--budget', '600');
  assert.notEqual(tooSmall.status,0); assert.match(tooSmall.stderr,/too small for essential metadata/);
  const cut = cli('context', key, '--budget', '1400');
  assert.equal(cut.status, 0, cut.stderr);
  assert.ok(Buffer.byteLength(JSON.stringify(JSON.parse(cut.stdout),null,2))<=1400);
  assert.match(cut.stderr, /^Context for .+ was cut to fit 1400 bytes: left out .+\. Use --budget \d+ to get all of it\.\n$/);
  const full = cli('context', key, '--budget', '100000');
  assert.equal(full.status, 0, full.stderr);
  assert.equal(full.stderr, '');
});

test('ticket todo renames a to-do with --text and keeps its state; empty text is refused', async t => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'plantool todo '));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  const env = { ...process.env, PLANTOOL_NO_REGISTER: '1', PLANTOOL_SIMILAR: 'off' };
  const plantool = (...a:string[]) => spawnSync(process.execPath, [cli, ...a], { cwd, env, encoding: 'utf8' });
  assert.equal(plantool('init', '--name', 'todo', '--key', 'TDO').status, 0);
  assert.equal(plantool('ticket', 'create', '--title', 'Steps', '--todo', 'first;second').status, 0);
  assert.equal(plantool('ticket', 'todo', 'TDO-1', '1').status, 0);
  const renamed = plantool('ticket', 'todo', 'TDO-1', '2', '--text', 'second, renamed');
  assert.equal(renamed.status, 0, renamed.stderr);
  assert.match(renamed.stdout, /\[ \] 2\. second, renamed/);
  assert.match(plantool('ticket', 'show', 'TDO-1').stdout, /\[x\] 1\. first/);
  assert.notEqual(plantool('ticket', 'todo', 'TDO-1', '2', '--text', '   ').status, 0);
});
