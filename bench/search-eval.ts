// Search quality gate (PLAN-7, earlier PM-31): compares keyword, semantic and hybrid ranking per model on the
// fixture plan in search-eval.json, and calibrates the "likely overlap" strength of plantool similar against the
// robust strength used by the create hint on the same fixture.
// Usage: deno run --allow-read --allow-write --allow-env --allow-sys --allow-run=git bench/search-eval.ts [model ...]
// Optional real models require separately configured embedding support. For an offline smoke use PLANTOOL_EMBEDDER=hash.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initProject, openProject } from '../src/index.ts';
import { getEmbedder, DEFAULT_MODEL } from '../src/embedder.ts';
import { closeCaches, updateIndex, semanticSearch, hybridSearch, similarTickets, relatedByEmbedding, OVERLAP_Z, HINT_STRENGTH } from '../src/semantic.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
interface EvaluationFixture {tickets:{ref:string;title:string;description:string}[]; queries:{q:string;lang:string;relevant:string[]}[];}
interface RankingHit {id:string;type:string;}
interface MetricRow {lang:string;recall5:number;rr:number;}
interface Metric {recall5:number;mrr10:number;n:number;}
interface Pair {ref:string;other:string;plain:number|undefined;robust:number|undefined;kind:"related"|"unrelated";}
const set = JSON.parse(await fs.readFile(path.join(here, 'search-eval.json'), 'utf8')) as EvaluationFixture;
const models = process.argv.slice(2).length ? process.argv.slice(2) : [DEFAULT_MODEL];

// A throwaway project with the fixture plan; the repository's own plan is not touched.
const home = await fs.mkdtemp(path.join(os.tmpdir(), 'plantool-eval-home-')); const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'plantool-eval-'));
process.env.PLANTOOL_HOME = home; process.env.PLANTOOL_NO_REGISTER = '1';
await initProject({ cwd, name: 'Fixture', key: 'FX' });
const p = await openProject({ cwd });
const refToId = new Map<string,string>(), idToRef = new Map<string,string>();
function fixtureId(ref:string):string {const id=refToId.get(ref);if(id===undefined)throw Error("Unknown fixture reference: "+ref);return id;}
for (const t of set.tickets) { const made = await p.tickets.create({ title: t.title, description: t.description }); refToId.set(t.ref, made.id); idToRef.set(made.id, t.ref); }

async function metrics(rank:(query:string)=>Promise<readonly RankingHit[]>):Promise<Record<string,Metric>> {
  const rows:MetricRow[] = [];
  for (const c of set.queries) {
    const refs:string[] = []; for (const h of await rank(c.q)) { const ref=idToRef.get(h.id);if (h.type === 'ticket' && refs.length < 10 && ref!==undefined) refs.push(ref); }
    const firstHit = refs.findIndex(r => c.relevant.includes(r));
    rows.push({ lang: c.lang, recall5: refs.slice(0, 5).filter(r => c.relevant.includes(r)).length / Math.min(c.relevant.length, 5), rr: firstHit >= 0 ? 1 / (firstHit + 1) : 0 });
  }
  const avg = (xs:MetricRow[], f:(row:MetricRow)=>number) => xs.length ? xs.reduce((s, x) => s + f(x), 0) / xs.length : 0;
  const by = (l:string) => rows.filter(r => l === 'all' || r.lang === l);
  return Object.fromEntries(['all', 'en', 'de', 'mixed'].map(l => [l, { recall5: +avg(by(l), r => r.recall5).toFixed(3), mrr10: +avg(by(l), r => r.rr).toFixed(3), n: by(l).length }]));
}
const fmt = (m:Record<string,Metric>) => ['all', 'en', 'de', 'mixed'].map(l => `${l}: R@5 ${m[l].recall5.toFixed(2)} MRR ${m[l].mrr10.toFixed(2)}`).join(' | ');
console.log(`${set.queries.length} queries on ${set.tickets.length} fixture tickets`);
console.log('keyword                     ', fmt(await metrics(q => p.search(q, { types: ['ticket'] }))));

// Calibration: every ticket with siblings (same ref group) against all others, plain z (similar) and robust (create hint).
const groups = new Map<string,string[]>(); for (const c of set.queries) for (const r of c.relevant) groups.set(r, c.relevant);
const siblingsOf = (ref:string) => [...new Set(groups.get(ref) ?? [])].filter(r => r !== ref);
const allRefs = set.tickets.map(t => t.ref);
for (const model of models) {
  const embedder = await getEmbedder({ model });
  const modelLabel = process.env.PLANTOOL_EMBEDDER === "hash" ? "hash (offline fixture)" : model.split("/")[1];
  await updateIndex(p, { embedder });
  console.log(`${modelLabel.padEnd(28)}semantic ${fmt(await metrics(async q => (await semanticSearch(p, q, { embedder, types: ['ticket'], limit: 20 })).hits))}`);
  console.log(`${''.padEnd(28)}hybrid   ${fmt(await metrics(async q => (await hybridSearch(p, q, { embedder, types: ['ticket'] })).hits))}`);
  const rows:Pair[] = [];
  for (const ref of allRefs) {
    const sim = await similarTickets(p, fixtureId(ref), { limit: 100, minStrength: -Infinity, embedder });
    const plain = new Map(sim.map(s => [idToRef.get(s.id), s.strength]));
    const others = (await p.tickets.list({ limit: Infinity })).filter(t => t.id !== refToId.get(ref));
    const robust = new Map((await relatedByEmbedding(p, await p.tickets.get(fixtureId(ref)), others, { embedder, minStrength: -Infinity, limit: 100 })).map(r => [idToRef.get(r.ticket.id), r.strength]));
    const sib = siblingsOf(ref);
    for (const other of sib) rows.push({ ref, other, plain: plain.get(other), robust: robust.get(other), kind: 'related' });
    for (const other of allRefs.filter(r => r !== ref && !sib.includes(r))) rows.push({ ref, other, plain: plain.get(other), robust: robust.get(other), kind: 'unrelated' });
  }
  const r = rows.filter(x => x.kind === 'related'), u = rows.filter(x => x.kind === 'unrelated');
  const finiteNumber=(n:unknown):n is number=>typeof n==="number"&&Number.isFinite(n);
  const pct = (xs:(number|undefined)[], q:number) => { const s = xs.filter(finiteNumber).sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))].toFixed(2) : 'n/a'; };
  const share = (xs:Pair[], key:"plain"|"robust", t:number) => (xs.filter(x => {const score=x[key];return finiteNumber(score)&&score>=t;}).length / xs.length * 100).toFixed(0) + '%';
  console.log(`  calibration (${modelLabel}): related pairs ${r.length}, unrelated pairs ${u.length}`);
  console.log(`    plain z  related median ${pct(r.map(x => x.plain), 0.5)} min ${pct(r.map(x => x.plain), 0)} | unrelated p95 ${pct(u.map(x => x.plain), 0.95)} max ${pct(u.map(x => x.plain), 1)} | related >= ${OVERLAP_Z}: ${share(r, 'plain', OVERLAP_Z)} | unrelated >= ${OVERLAP_Z}: ${share(u, 'plain', OVERLAP_Z)}`);
  console.log(`    robust   related median ${pct(r.map(x => x.robust), 0.5)} min ${pct(r.map(x => x.robust), 0)} | unrelated p95 ${pct(u.map(x => x.robust), 0.95)} max ${pct(u.map(x => x.robust), 1)} | related >= ${HINT_STRENGTH}: ${share(r, 'robust', HINT_STRENGTH)} | unrelated >= ${HINT_STRENGTH}: ${share(u, 'robust', HINT_STRENGTH)}`);
}
closeCaches(); await fs.rm(home, { recursive: true, force: true }).catch(() => {}); await fs.rm(cwd, { recursive: true, force: true }).catch(() => {});
