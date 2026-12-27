import { isRepairableCacheError } from '../src/sqlite-errors.ts';
import test,{type TestContext} from 'node:test';
import {present} from './typed-fixtures.ts';
import type {Embedder} from '../src/semantic-api-types.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { initProject, openProject } from '../src/index.js';
import { splitText, cacheDir, openCache, closeCaches } from '../src/semantic.js';

process.env.PLANTOOL_EMBEDDER = 'hash';
async function setup(t:TestContext) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'plantool-sem-home-')); const prev = process.env.PLANTOOL_HOME; process.env.PLANTOOL_HOME = home;
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'plantool-sem-'));
  t.after(async () => { closeCaches(); process.env.PLANTOOL_HOME = prev; await fs.rm(home, { recursive: true, force: true }); await fs.rm(cwd, { recursive: true, force: true }); });
  await initProject({ cwd, name: 'Shop' }); return openProject({ cwd });
}

test('splitText keeps paragraphs together and bounds chunk length', () => {
  const parts = splitText('First paragraph.\n\nSecond paragraph.\n\n' + 'Long sentence. '.repeat(80), 200);
  assert.equal(parts[0], 'First paragraph. Second paragraph.');
  assert.ok(parts.every(x => x.length <= 200)); assert.ok(parts.length > 3);
});

test('index builds incrementally, survives deletes and lives outside the repository', async t => {
  const p = await setup(t);
  const header = await p.tickets.create({ title: 'Header' });
  const nav = await p.tickets.create({ title: 'Main navigation', parentId: header.id, description: 'Links to shop, blog and contact.' });
  await p.tickets.create({ title: 'Shopping cart total', description: 'Sum line items and taxes.' });
  await p.comments.add(nav.id, { body: 'Use a burger menu on mobile.' });
  await p.documents.create('goals', { title: 'Launch', body: '## Navigation\nEasy to find pages.' });
  assert.equal((await p.semantic.status()).available, false);
  const first = await p.semantic.update(); assert.equal(first.sources, 5); assert.ok(first.embedded >= 5);
  assert.ok(await fs.access(path.join(cacheDir(p.config.projectId), 'db.sqlite')).then(() => true));
  assert.equal(await fs.access(path.join(p.dir, 'db.sqlite')).then(() => true, () => false), false);
  const again = await p.semantic.update(); assert.equal(again.changed, 0); assert.equal(again.embedded, 0);
  await p.tickets.update(nav.id, { description: 'Links to shop, blog, contact and imprint.' });
  const third = await p.semantic.update(); assert.equal(third.changed, 1);
  const extra = await p.tickets.create({ title: 'Temporary' }); await p.semantic.update();
  await fs.rm(path.join(p.dir, 'tickets', extra.id.slice(0, 2), extra.id + '.json'));
  const afterDelete = await p.semantic.update(); assert.equal(afterDelete.sources, 5);
  const st = await p.semantic.status(); assert.equal(st.available, true); assert.equal(st.mode, 'hybrid'); assert.ok(present(st.generation) >= 3);
});

test('semantic, hybrid and similar search rank related texts and fall back to keywords', async t => {
  const p = await setup(t);
  const header = await p.tickets.create({ title: 'Header' });
  const nav = await p.tickets.create({ title: 'Header navigation menu', parentId: header.id });
  const other = await p.tickets.create({ title: 'Navigation menu at the top' });
  await p.tickets.create({ title: 'Invoice PDF export' });
  const fallback = await p.semantic.hybrid('navigation');
  assert.equal(fallback.mode, 'keyword'); assert.match(present(fallback.fallbackReason), /not been built|not built/);
  await p.semantic.update();
  const sem = await p.semantic.search('navigation menu', { types: ['ticket'] });
  assert.ok(sem.hits.findIndex(h => h.id === other.id) < sem.hits.findIndex(h => h.title === 'Invoice PDF export'));
  const hybrid = await p.semantic.hybrid('navigation');
  assert.equal(hybrid.mode, 'hybrid'); assert.ok(hybrid.hits.some(h => Array.isArray(h.matchedBy)&&h.matchedBy.includes('semantic')));
  const similar = await p.semantic.similar(present(p.ticketKey(nav)), { minScore: 0, minStrength: -Infinity });
  assert.equal(similar[0].id, other.id, 'closest unrelated-by-hierarchy ticket first'); assert.ok(!similar.some(s => s.id === header.id), 'ancestors are excluded');
  const byText = await p.semantic.similarText('navigation menu at the top', { limit: 2 });
  assert.equal(byText.length, 2, 'free text lists the top matches without a strength cut');
  assert.ok(byText.some(s => s.id === other.id) && byText.some(s => s.id === nav.id), 'both navigation tickets come first');
  await assert.rejects(() => p.semantic.similarText('  '), { code: 'VALIDATION' });
  await assert.rejects(() => p.semantic.search('   '), { code: 'VALIDATION' });
});

test('a corrupt cache database is moved aside and rebuilt', async t => {
  const p = await setup(t); await p.tickets.create({ title: 'A' });
  closeCaches(); const dir = cacheDir(p.config.projectId); await fs.mkdir(dir, { recursive: true }); await fs.writeFile(path.join(dir, 'db.sqlite'), 'not a database');
  const [db, concurrent] = await Promise.all([openCache(p.config.projectId), openCache(p.config.projectId)]);
  assert.strictEqual(db, concurrent, 'simultaneous opens share one initialized connection');
  assert.ok((await fs.readdir(dir)).some(f => f.startsWith('db.sqlite.broken-')));
  assert.equal((await p.semantic.update()).sources, 1);
});

test('a non-database open failure is propagated without quarantining the cache path', async t => {
  const p = await setup(t); closeCaches();
  const dir = cacheDir(p.config.projectId); await fs.mkdir(path.join(dir, 'db.sqlite'), { recursive: true });
  await assert.rejects(() => openCache(p.config.projectId));
  assert.deepEqual(await fs.readdir(dir), ['db.sqlite']);
  assert.equal((await fs.stat(path.join(dir, 'db.sqlite'))).isDirectory(), true);
});

test('relatedByEmbedding flags tickets that stand out, also in groups, needs enough tickets and returns nothing when the model is missing', async t => {
  const { relatedByEmbedding, robustStrengths, HINT_STRENGTH, MIN_HINT_POPULATION } = await import('../src/semantic.js');
  // Titles about trading point the same way as the new ticket; every other title is a little off, each by a different amount.
  const fake = { async embed(texts:string[]) { return texts.map(x => { const n = Number(/\d+/.exec(x)?.[0] ?? 0); return x.toLocaleLowerCase().includes('trade') ? Float32Array.from([1, 0.05]) : Float32Array.from([1, 1 + n / 40]); }); } };
  const p = { config: {} };
  const ticket = { title: 'Trade offer flow' };
  const filler = Array.from({ length: 20 }, (_, i) => ({ id: `f${i}`, title: `Unrelated work ${i}` }));
  const one = await relatedByEmbedding(p, ticket, [...filler, { id: 'dup', title: 'Trade offer review' }], { embedder: fake });
  assert.deepEqual(one.map(h => h.ticket.id), ['dup']);
  assert.ok(one[0].strength >= HINT_STRENGTH);
  // A group of related tickets does not hide its members.
  const group = ['a', 'b', 'c'].map(id => ({ id, title: `Trade screen ${id}` }));
  assert.deepEqual((await relatedByEmbedding(p, ticket, [...filler, ...group], { embedder: fake })).map(h => h.ticket.id).sort(), ['a', 'b', 'c']);
  // Nothing stands out among the unrelated ones.
  assert.deepEqual(await relatedByEmbedding(p, ticket, filler, { embedder: fake }), []);
  // Too few tickets to say what is usual: no hint, even for an obvious twin.
  assert.deepEqual(await relatedByEmbedding(p, ticket, [...filler.slice(0, MIN_HINT_POPULATION - 2), { id: 'dup', title: 'Trade offer review' }], { embedder: fake }), []);
  assert.deepEqual(robustStrengths([0.5, 0.5, 0.5, 0.9]), [0, 0, 0, 0]);
  const none = await relatedByEmbedding(p, ticket, [...filler, { id: 'dup', title: 'Trade offer review' }], { embedder: { embed: async () => { const e = Object.assign(new Error('x'), { code: 'SEMANTIC_UNAVAILABLE' }); throw e; } } });
  assert.deepEqual(none, []);
});

test('with an index the create hint embeds only the new ticket and reuses the stored title vectors', async t => {
  const { getEmbedder } = await import('../src/embedder.js');
  const { relatedByEmbedding } = await import('../src/semantic.js');
  const p = await setup(t);
  const base = await getEmbedder({});
  const calls:number[] = []; const counting:Embedder = { id: base.id, model:base.model, dim: base.dim, embed: async (texts, o) => { calls.push(texts.length); return base.embed(texts, o); } };
  const tickets = [];
  for (let i = 0; i < 12; i++) tickets.push(await p.tickets.create({ title: `Filler topic ${i}`, description: `Details ${i}` }));
  const withoutIndex = await relatedByEmbedding(p, { title: 'Trade offer flow' }, tickets, { embedder: counting, minStrength: -Infinity });
  assert.equal(calls.pop(), tickets.length + 1, 'without an index every ticket is embedded');
  await p.semantic.update({ embedder: base });
  const withIndex = await relatedByEmbedding(p, { title: 'Trade offer flow' }, tickets, { embedder: counting, minStrength: -Infinity });
  assert.equal(calls.pop(), 1, 'with an index only the new ticket is embedded');
  assert.equal(withIndex.length, withoutIndex.length);
});

test('repair classification accepts only schema mismatch or explicit SQLite corruption', () => {
  for (const error of [
    { code: 'SCHEMA' }, { errcode: 11 }, { errcode: 26 },
    { code: 'ERR_SQLITE_ERROR', message: 'file is not a database' },
    { code: 'ERR_SQLITE_ERROR', message: 'database disk image is malformed' },
  ]) assert.equal(isRepairableCacheError(error), true);
  for (const error of [
    null, undefined, 'file is not a database', new Error('file is not a database'),
    { code: 'ERR_SQLITE_ERROR', message: 'database is locked' },
    { code: 'ERR_SQLITE_ERROR', message: 'attempt to write a readonly database' },
    { code: 'ERR_SQLITE_ERROR', message: 'file is not a database', errcode: 5 },
    { code: 'EACCES', message: 'file is not a database' },
    { errcode: 10 }, { errcode: 14 },
  ]) assert.equal(isRepairableCacheError(error), false);
});

test('typed SQLite cache uses project UUIDs and isolates registry homes, closing in-flight opens safely', async t => {
  const p = await setup(t);
  const {openCache: typedOpen, cacheDir: typedDir, closeCaches: typedClose} = await import('../src/semantic-cache.ts');
  assert.equal(typedOpen,openCache);assert.equal(typedDir,cacheDir);assert.equal(typedClose,closeCaches);
  assert.throws(()=>typedDir('../outside'),{code:'VALIDATION'});
  await assert.rejects(()=>typedOpen('invalid'),{code:'VALIDATION'});
  const firstHome=process.env.PLANTOOL_HOME,id=p.config.projectId,first=await typedOpen(id);
  first.prepare("INSERT INTO meta(key,value) VALUES('test','first')").run();
  const second=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-cache-second-'));t.after(()=>fs.rm(second,{recursive:true,force:true}));
  process.env.PLANTOOL_HOME=second;
  const other=await typedOpen(id);assert.notEqual(first,other);
  assert.equal(other.prepare("SELECT value FROM meta WHERE key='test'").get(),undefined);
  assert.equal(present(first.prepare("SELECT value FROM meta WHERE key='test'").get()).value,'first');
  process.env.PLANTOOL_HOME=firstHome;typedClose();
  const pending=typedOpen(id);typedClose();await assert.rejects(pending,/closed while opening/);
  const reopened=await typedOpen(id);assert.equal(present(reopened.prepare("SELECT value FROM meta WHERE key='test'").get()).value,'first');
});

test('obsolete typed cache schema is quarantined and rebuilt, never changing canonical JSON',async t=>{
  const p=await setup(t);const ticket=await p.tickets.create({title:'Canonical'});
  const file=path.join(p.dir,'tickets',ticket.id.slice(0,2),ticket.id+'.json'),before=await fs.readFile(file);
  const db=await openCache(p.config.projectId);db.prepare("UPDATE meta SET value='99' WHERE key='schema'").run();closeCaches();
  const restored=await openCache(p.config.projectId);assert.equal(present(restored.prepare("SELECT value FROM meta WHERE key='schema'").get()).value,'1');
  assert.ok((await fs.readdir(cacheDir(p.config.projectId))).some(f=>f.startsWith('db.sqlite.broken-')));
  assert.deepEqual(await fs.readFile(file),before);
});

test('typed source chunking handles hard boundaries and fresh keyword reads do not create SQLite',async t=>{
  const p=await setup(t);const typed=await import('../src/semantic-index.ts');
  assert.equal(typed.splitText,splitText);
  for(const n of [1,2,7,40]){const chunks=splitText('x'.repeat(101),n);assert.ok(chunks.every(c=>c.length<=n));assert.equal(chunks.join(''),'x'.repeat(101));}
  assert.throws(()=>splitText('a',0),{code:'VALIDATION'});
  await p.tickets.create({title:'No SQLite keyword'});
  assert.equal((await p.semantic.hybrid('keyword')).mode,'keyword');
  assert.equal(await fs.access(cacheDir(p.config.projectId)).then(()=>true,()=>false),false);
  const projected=await typed.projectSources(p);assert.equal(projected[0].chunks[0],'No SQLite keyword');
});

test('typed index resumes committed batches after interruption, rejects malformed vectors and rolls back failed SQL writes',async t=>{
  const p=await setup(t);const {getEmbedder}=await import('../src/embedder.ts');const base=await getEmbedder();
  for(let i=0;i<33;i++)await p.tickets.create({title:'Typed source '+i,description:'Description '+i});
  const db=await openCache(p.config.projectId);
  await assert.rejects(()=>p.semantic.update({embedder:base,onProgress:()=>{throw new Error('injected interruption');}}),/injected interruption/);
  const row=()=>{const result=present(db.prepare('SELECT generation,status FROM index_state WHERE root=? AND model=?').get(path.resolve(p.root),base.id));assert.equal(typeof result.generation,'number');assert.equal(typeof result.status,'string');return result as {generation:number;status:string};};
  const sources=()=>present(db.prepare('SELECT count(*) AS n FROM sources').get()).n;
  assert.equal(sources(),32);assert.equal(row().status,'error');assert.equal((await p.semantic.status()).available,false);assert.equal((await p.semantic.hybrid('Typed')).mode,'keyword');
  const before=row().generation;const resumed=await p.semantic.update({embedder:base});assert.equal(resumed.changed,1);assert.equal(resumed.sources,33);assert.ok(row().generation>before);
  const stable=row().generation;assert.equal((await p.semantic.update({embedder:base})).changed,0);assert.equal(row().generation,stable);
  const a=await p.tickets.create({title:'Rollback target A'}),b=await p.tickets.create({title:'Rollback target B'});
  await assert.rejects(()=>p.semantic.update({embedder:{...base,async embed(){return [new Float32Array(2)];}}}),/Embedding response|Invalid embedding/);
  assert.equal(sources(),33);assert.equal(row().generation,stable);
  db.exec("CREATE TRIGGER reject_test_chunk BEFORE INSERT ON chunks WHEN NEW.source_id='"+b.id+"' BEGIN SELECT RAISE(ABORT,'injected SQL failure'); END");
  await assert.rejects(()=>p.semantic.update({embedder:base}),/injected SQL failure/);
  assert.equal(sources(),33);assert.equal(row().generation,stable);assert.equal(present(db.prepare('SELECT count(*) AS n FROM chunks WHERE source_id=?').get(a.id)).n,0);
  db.exec('DROP TRIGGER reject_test_chunk');
  const recovered=await p.semantic.update({embedder:base});assert.equal(recovered.changed,2);assert.equal(recovered.sources,35);assert.equal(row().status,'ready');
});

test('typed ranking sorts equal matches deterministically and rejects corrupt vector rows', async t => {
  const p = await setup(t);
  const a = await p.tickets.create({title:'Identical navigation'});
  const b = await p.tickets.create({title:'Identical navigation'});
  const { getEmbedder } = await import('../src/embedder.ts');
  const embedder = await getEmbedder({});
  await p.semantic.update({embedder});
  const result = await p.semantic.search('Identical navigation', {embedder});
  assert.deepEqual(result.hits.map(x=>x.id), [a.id,b.id].sort());
  const db = await openCache(p.config.projectId);
  db.prepare('UPDATE embeddings SET vector=?').run(new Uint8Array([0,1]));
  closeCaches();
  await assert.rejects(()=>p.semantic.search('navigation',{embedder}), /Invalid semantic cache/);
  const fallback=await p.semantic.hybrid('navigation',{embedder});
  assert.equal(fallback.mode,'keyword');
  assert.match(present(fallback.fallbackReason),/Invalid semantic cache/);
  assert.deepEqual(fallback.hits.map(h=>h.id).sort(),[a.id,b.id].sort());
  assert.equal((await p.tickets.list({limit:Infinity})).length,2);
});
test('ranking cache is scoped to the actual database, even with identical generations', async t => {
  const p = await setup(t);
  const a=await p.tickets.create({title:'Navigation'});
  await p.semantic.update();
  assert.equal((await p.semantic.search('Navigation')).hits[0].id,a.id);
  const home=process.env.PLANTOOL_HOME;
  const second=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-sem-second-'));
  try{
    process.env.PLANTOOL_HOME=second;
    assert.equal((await p.semantic.search('Navigation')).hits.length,0);
    await p.semantic.update();
    assert.equal((await p.semantic.search('Navigation')).hits[0].id,a.id);
    // A replacement handle at the same generation must reload rather than reuse.
    const db=await openCache(p.config.projectId);
    db.prepare('DELETE FROM embeddings').run();
    closeCaches();
    await assert.rejects(()=>p.semantic.search('Navigation'),/Invalid semantic cache/);
  }finally{closeCaches();process.env.PLANTOOL_HOME=home;await fs.rm(second,{recursive:true,force:true})}
});
test('semantic query validates dimensions and finite values before scoring', async t=>{
  const p=await setup(t);
  await p.tickets.create({title:'Navigation'});
  const {getEmbedder}=await import('../src/embedder.ts');
  const base=await getEmbedder({});
  await p.semantic.update({embedder:base});
  const bad={...base,embed:async()=>[new Float32Array([NaN])]};
  await assert.rejects(()=>p.semantic.search('Navigation',{embedder:bad}),/Invalid embedding vector/);
  assert.equal((await p.semantic.hybrid('Navigation',{embedder:bad})).mode,'keyword');
});
