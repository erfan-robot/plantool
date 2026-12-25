import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { ConflictError, NotFoundError, ValidationError } from './index.js';
import { designModel } from './design.js';
import { sharedClaim, sharedRelease, claimsElsewhere } from './claims.js';
import { buildWorkGraph, isFinished, leaseActive, readinessOf } from './work-graph.ts';
export { isFinished, readinessOf } from './work-graph.ts';

import { TICKET_KINDS, PRIORITY_RANK } from './planning-types.ts';
export { TICKET_KINDS, PRIORITY_RANK } from './planning-types.ts';
const DEFAULT_LEASE_MINUTES = 60;

/** Load canonical project records, then use the pure shared graph. */
export async function workGraph(p) {
  const tickets = await p.tickets.list({ limit: Infinity });
  const relations = await p.relations.list();
  return buildWorkGraph(tickets, relations, await designModel(p, tickets));
}

/** Ready tickets, ranked for an agent: priority (inherited), unblocking impact, focus, age. */
export async function nextTickets(p, { limit = 5, parentId, now = Date.now(), includeSharedClaims = true } = {}) {
  const g = await workGraph(p);
  let pool = g.tickets;
  if (parentId) { if (!g.byId.has(parentId)) throw new NotFoundError(`Ticket not found: ${parentId}`); pool = [g.byId.get(parentId), ...g.descendants(parentId)]; }
  // Read-only exporters use the same ranking against the committed plan,
  // without reading machine-local worktree claims or agent identities.
  const elsewhere = includeSharedClaims ? await claimsElsewhere(p, now) : new Map();
  const candidates = pool.filter(t => !elsewhere.has(t.id) && (t.status === 'todo' || (t.status === 'in_progress' && t.assignee && !leaseActive(t, now))));
  const rows = [];
  for (const t of candidates) {
    if (!readinessOf(g, t, now).ready) continue;
    const ancestors = g.ancestors(t.id);
    // An explicit priority wins; the default 'normal' inherits from the nearest ancestor with an explicit priority.
    const source = [t, ...ancestors].find(x => x.priority && x.priority !== 'normal');
    const rank = PRIORITY_RANK[source?.priority] ?? 1;
    const seen = new Set(), stack = [t.id, ...ancestors.map(a => a.id)].flatMap(id => g.blocksOut.get(id) ?? []);
    while (stack.length) { const id = stack.pop(); if (seen.has(id)) continue; seen.add(id); stack.push(...(g.blocksOut.get(id) ?? [])); }
    const unblocks = [...seen].filter(id => !isFinished(g.byId.get(id))).length;
    const parent = t.parentId ? g.byId.get(t.parentId) : null;
    const focus = !!parent && ((g.children.get(parent.id) ?? []).some(s => s.id !== t.id && s.status === 'in_progress') || parent.status === 'in_progress');
    const effectivePriority = Object.keys(PRIORITY_RANK).find(k => PRIORITY_RANK[k] === rank);
    const reasons = [`priority ${effectivePriority}${effectivePriority !== t.priority ? ' (inherited)' : ''}`];
    if (unblocks) reasons.push(`unblocks ${unblocks} ticket(s)`);
    if (focus) reasons.push('continues active work in the same parent');
    if (t.status === 'in_progress') reasons.push(`lease of ${t.assignee.agent} expired`);
    rows.push({ id: t.id, key: p.ticketKey ? p.ticketKey(t) : null, title: t.title, kind: t.kind ?? 'task', status: t.status, priority: t.priority, effectivePriority, unblocks, focus, path: ancestors.map(a => a.title).reverse(), createdAt: t.createdAt, reasons });
  }
  rows.sort((a, b) => PRIORITY_RANK[b.effectivePriority] - PRIORITY_RANK[a.effectivePriority] || b.unblocks - a.unblocks || Number(b.focus) - Number(a.focus) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  return rows.slice(0, Math.max(0, limit));
}

/** Short cross-process lock outside the repository; protects claim against concurrent agents in one checkout. */
export async function withLock(p, id, fn) {
  const dir = path.join(os.tmpdir(), `plantool-locks-${createHash('sha256').update(p.root).digest('hex').slice(0, 16)}`);
  await fs.mkdir(dir, { recursive: true });
  const lock = path.join(dir, `${id}.lock`);
  for (let i = 0; ; i++) {
    try { await fs.mkdir(lock); break; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const st = await fs.stat(lock).catch(() => null);
      if (st && Date.now() - st.mtimeMs > 10_000) { await fs.rm(lock, { recursive: true, force: true }); continue; }
      if (i > 100) throw new ConflictError(`Ticket ${id} is locked by another plantool process`, { id });
      await new Promise(r => setTimeout(r, 50));
    }
  }
  try { return await fn(); } finally { await fs.rm(lock, { recursive: true, force: true }); }
}

export async function claimTicket(p, id, { agent, leaseMinutes = DEFAULT_LEASE_MINUTES, force = false, now = Date.now() } = {}) {
  if (!agent || typeof agent !== 'string' || !agent.trim()) throw new ValidationError('An agent name is required to claim a ticket');
  if (!Number.isFinite(Number(leaseMinutes)) || Number(leaseMinutes) <= 0) throw new ValidationError('Lease minutes must be a positive number');
  return withLock(p, id, async () => {
    const { ticket, revision } = await p.tickets.getVersioned(id);
    if (ticket.assignee && leaseActive(ticket, now) && ticket.assignee.agent !== agent && !force)
      throw new ConflictError(`Ticket is claimed by ${ticket.assignee.agent} until ${ticket.assignee.expiresAt}`, { id, assignee: ticket.assignee });
    const g = await workGraph(p);
    const r = readinessOf(g, { ...ticket, assignee: null, status: ticket.status === 'in_progress' ? 'todo' : ticket.status }, now);
    if (!r.ready && !force) throw new ConflictError(`Ticket is not ready: ${r.reasons.join('; ')}`, { id, reasons: r.reasons });
    const assignee = { agent: agent.trim(), claimedAt: new Date(now).toISOString(), expiresAt: new Date(now + Number(leaseMinutes) * 60_000).toISOString() };
    await sharedClaim(p, ticket.id, assignee, { force, now });
    try { return await p.tickets.update(id, { status: 'in_progress', assignee }, { expectedRevision: revision, force: true }); }
    catch (e) { await sharedRelease(p, ticket.id).catch(() => {}); throw e; }
  });
}

export async function releaseTicket(p, id, { agent, force = false } = {}) {
  return withLock(p, id, async () => {
    const { ticket, revision } = await p.tickets.getVersioned(id);
    if (!ticket.assignee) return ticket;
    if (agent && ticket.assignee.agent !== agent && !force) throw new ConflictError(`Ticket is claimed by ${ticket.assignee.agent}, not ${agent}`, { id, assignee: ticket.assignee });
    const r = await p.tickets.update(id, { assignee: null, status: ticket.status === 'in_progress' ? 'todo' : ticket.status }, { expectedRevision: revision, force: true });
    await sharedRelease(p, ticket.id, { force });
    return r;
  });
}

export async function finishTicket(p, id, { note, agent, force = false, outcome } = {}) {
  const before = new Set((await nextTickets(p, { limit: Infinity })).map(x => x.id));
  const ticket = await withLock(p, id, async () => {
    const { ticket, revision } = await p.tickets.getVersioned(id);
    if (ticket.assignee && leaseActive(ticket, Date.now()) && ticket.assignee.agent !== agent && !force)
      throw new ConflictError(`Ticket is claimed by ${ticket.assignee.agent}, not ${agent}`, { id, assignee: ticket.assignee });
    const r = await p.tickets.update(id, { status: 'done', assignee: null, ...(outcome ? { outcome } : {}) }, { expectedRevision: revision, force });
    await sharedRelease(p, ticket.id, { force: true });
    return r;
  });
  const comment = note?.trim() ? await p.comments.add(id, { body: note, author: agent ?? 'local' }) : null;
  const unblocked = (await nextTickets(p, { limit: Infinity })).filter(x => !before.has(x.id));
  return { ticket, comment, unblocked };
}
