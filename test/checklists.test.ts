import test, {type TestContext} from 'node:test';
import {present} from './typed-fixtures.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { initProject, openProject } from '../src/index.ts';

async function project(t:TestContext) { const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'plantool-bp-')); t.after(() => fs.rm(cwd, { recursive: true, force: true })); await initProject({ cwd }); return openProject({ cwd }); }

test('checklists resolve inheritance, suggest by title and expand a ticket into child tickets', async t => {
  const p = await project(t);
  const header = await p.checklists.get('header');
  assert.ok(header.items.some(i => i.id === 'logo') && header.items.some(i => i.id === 'a11y' && i.from === 'ui-component'));
  const h = await p.tickets.create({ title: 'Site header' });
  assert.equal((await p.checklists.suggest(h.id))[0].name, 'header');
  assert.deepEqual(await p.checklists.suggest((await p.tickets.create({ title: 'Database migrations' })).id), []);
  assert.equal((await p.checklists.suggest((await p.tickets.create({ title: 'Trade offers', kind: 'feature' })).id))[0].name, 'feature');
  const dry = await p.checklists.apply(h.id, 'header', { dryRun: true });
  assert.ok(present(dry.create).every(i => !i.optional)); assert.equal((await p.tickets.get(h.id)).checklist, undefined);
  const r = await p.checklists.apply(h.id, 'header');
  assert.equal(r.created.length, present(dry.create).length);
  const child = await p.tickets.get(r.created[0].id);
  assert.equal(child.parentId, h.id); assert.deepEqual(child.origin, { checklist: 'header', item: r.created[0].item });
  assert.deepEqual(present(r.coverage).missing, []); assert.ok(present(r.coverage).undecided.includes('cart'));
  // re-applying never duplicates; --only adds an optional item
  assert.equal((await p.checklists.apply(h.id, 'header')).created.length, 0);
  assert.equal((await p.checklists.apply(h.id, 'header', { only: ['cart'] })).created.length, 1);
  await assert.rejects(p.checklists.skip(h.id, 'sticky', ' '), { code: 'VALIDATION' });
  const c = await p.checklists.skip(h.id, 'sticky', 'static header');
  assert.equal(present(c.items.find(i => i.id === 'sticky')).state, 'skipped');
  assert.equal(present((await p.checklists.skip(h.id, 'sticky', null)).items.find(i => i.id === 'sticky')).state, 'open');
  await assert.rejects(p.checklists.apply(h.id, 'footer'), { code: 'CONFLICT' });
  // an item can be answered on the ticket itself instead of becoming a ticket; attaching creates nothing
  const feat = await p.tickets.create({ title: 'Trade offers', kind: 'feature' });
  const attached = await p.checklists.apply(feat.id, 'feature', { only: [] });
  assert.equal(attached.created.length, 0); assert.equal(present(attached.coverage).missing.length, 3);
  await assert.rejects(p.checklists.answer(feat.id, 'states', ''), { code: 'VALIDATION' });
  const ans = await p.checklists.answer(feat.id, 'states', 'see description');
  assert.equal(present(ans.items.find(i => i.id === 'states')).state, 'answered'); assert.ok(!ans.missing.includes('states'));
  assert.equal((await p.checklists.apply(feat.id, 'feature')).created.length, 2);
  assert.equal(present((await p.checklists.answer(feat.id, 'states', null)).items.find(i => i.id === 'states')).state, 'open');
  const ctx = await p.context(h.id, { budget: 1e9 });
  assert.equal(present(ctx.checklist).name, 'header'); assert.ok(present(ctx.checklist).undecided.includes('sticky'));
  const check = await p.check();
  assert.ok(check.warnings.some(w => w.code === 'CHECKLIST_UNDECIDED'));
});

test('project checklists in .plan/checklists override built-ins and are validated', async t => {
  const p = await project(t);
  const r = await p.checklists.init('header');
  const file = path.join(p.root, r.file); const bp = JSON.parse(await fs.readFile(file, 'utf8'));
  bp.items.push({ id: 'language', title: 'Language switch in the header' }); await fs.writeFile(file, JSON.stringify(bp));
  assert.ok((await p.checklists.get('header')).items.some(i => i.id === 'language'));
  assert.equal(present((await p.checklists.list()).find(b => b.name === 'header')).source, 'project');
  await assert.rejects(p.checklists.init('header'), { code: 'CONFLICT' });
  await fs.writeFile(path.join(p.dir, 'checklists', 'bad.json'), JSON.stringify({ name: 'bad', items: [{ id: 'X Y', title: 'x' }] }));
  await assert.rejects(p.checklists.list(), { code: 'VALIDATION' });
});

test('product checklist orders its items: the stack waits for the platform, the UI structure waits for stack and features', async t => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'plantool order ')); t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  await initProject({ cwd, name: 'Shop' }); const p = await openProject({ cwd });
  const root = await p.tickets.create({ title: 'Shop app' });
  const r = await p.checklists.apply(root.id, 'product');
  const byItem = new Map(r.created.map(c => [c.item, c.id]));
  const rels = await p.relations.list();
  const has = (from:string, to:string) => rels.some(x => x.type === 'blocks' && x.sourceId === byItem.get(from) && x.targetId === byItem.get(to));
  assert.ok(has('platform', 'stack')); assert.ok(has('stack', 'ui-structure')); assert.ok(has('core-features', 'ui-structure'));
  assert.ok(has('goal', 'platform'));
  assert.ok(!has('ui-structure', 'stack'));
});

test('typed checklist model validates persisted shapes and canonical import identity', async t => {
  const { BUILTIN_CHECKLISTS, validateTicketChecklist, validateTicketOrigin } = await import('../src/checklists.ts');
  const model = await import('../src/checklist-model.ts');
  assert.equal(BUILTIN_CHECKLISTS, model.BUILTIN_CHECKLISTS);
  assert.equal(validateTicketChecklist, model.validateTicketChecklist);
  assert.equal(validateTicketOrigin, model.validateTicketOrigin);
  for (const definition of BUILTIN_CHECKLISTS) assert.equal(model.validateChecklist(definition), definition);
  const p = await project(t);
  const { file } = await p.checklists.init('typed-test');
  const abs = path.join(p.root, file);
  const valid = { name: 'typed-test', title: 'Test', match: ['test'], items: [{ id: 'choose', title: 'Choose', kind: 'decision', optional: false, criteria: [{ id: 'cost', name: 'Cost', weight: 2 }], options: ['A', 'B'] }, { id: 'implement', title: 'Do it', after: ['choose'], acceptance: ['Pass'], labels: ['test'] }] };
  await fs.writeFile(abs, JSON.stringify(valid));
  assert.deepEqual(model.validateChecklist(JSON.parse(await fs.readFile(abs, 'utf8'))), valid);
  assert.equal((await p.checklists.get('typed-test')).items.length, 2);
  for (const malformed of [
    { ...valid, items: [{ id: 1, title: 'Number id' }] },
    { ...valid, items: [{ id: 'a', title: 'A', after: 'choose' }] },
    { ...valid, items: [{ id: 'a', title: 'A', acceptance: [1] }] },
    { ...valid, items: [{ id: 'a', title: 'A', optional: 'false' }] },
    { ...valid, items: [{ id: 'a', title: 'A', criteria: [{ id: 'cost', name: 'Cost', weight: 0 }] }] },
  ]) {
    await fs.writeFile(abs, JSON.stringify(malformed));
    await assert.rejects(p.checklists.list(), { code: 'VALIDATION' });
  }
  for (const malformed of [{ name: 'header', skipped: null }, { name: 'header', answered: { logo: false } }, { name: 7 }]) {
    assert.throws(() => validateTicketChecklist(malformed), { code: 'VALIDATION' });
  }
  assert.throws(() => validateTicketOrigin({ checklist: 'header', item: 1 }), { code: 'VALIDATION' });
  assert.doesNotThrow(() => validateTicketChecklist({ name: 'header', skipped: { logo: 'not needed' }, answered: { search: 'see text' } }));
  assert.doesNotThrow(() => validateTicketOrigin({ checklist: 'header', item: 'logo' }));
});

test('typed checklist API keeps override precedence, cycle errors, and dry-run semantics', async t => {
  const p = await project(t);
  const api = await import('../src/checklists.ts');
  const publicApi = await import('../src/index.ts');
  assert.equal(publicApi.attachChecklistApi, api.attachChecklistApi);
  await p.checklists.init('typed-parent');
  await p.checklists.init('typed-child');
  const dir = path.join(p.dir, 'checklists');
  await fs.writeFile(path.join(dir, 'typed-parent.json'), JSON.stringify({ name: 'typed-parent', items: [{ id: 'shared', title: 'Parent item' }, { id: 'inherited', title: 'Inherited part' }] }));
  await fs.writeFile(path.join(dir, 'typed-child.json'), JSON.stringify({ name: 'typed-child', extends: 'typed-parent', items: [{ id: 'shared', title: 'Child override' }] }));
  const resolved = await p.checklists.get('typed-child');
  assert.deepEqual(resolved.items.map(i => [i.id, i.title, i.from]), [['shared', 'Child override', 'typed-child'], ['inherited', 'Inherited part', 'typed-parent']]);
  const ticket = await p.tickets.create({ title: 'Typed parent' });
  assert.equal((await p.checklists.coverage(ticket.id)).checklist, null);
  const dry = await p.checklists.apply(ticket.id, 'typed-child', { dryRun: true, only: ['shared'] });
  assert.deepEqual(dry.create, [{ item: 'shared', title: 'Child override', optional: false }]);
  assert.deepEqual(dry.created, []);
  assert.equal((await p.tickets.get(ticket.id)).checklist, undefined);
  const applied = await p.checklists.apply(ticket.id, 'typed-child', { only: ['shared'] });
  assert.equal(applied.created.length, 1);
  assert.deepEqual(present(applied.coverage).missing, ['inherited']);
  await fs.writeFile(path.join(dir, 'typed-parent.json'), JSON.stringify({ name: 'typed-parent', extends: 'typed-child', items: [] }));
  await assert.rejects(p.checklists.get('typed-child'), { code: 'VALIDATION' });
  const errored = await p.checklists.coverage(ticket.id);
  assert.match(present(errored.error), /inheritance cycle/);
  assert.equal(present(errored.checklist).missing, true);
  await assert.rejects(p.checklists.get('missing-checklist'), { code: 'NOT_FOUND' });
});
