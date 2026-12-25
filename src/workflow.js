import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { ConflictError, ValidationError } from './index.js';
import { designModel } from './design.js';
import { sharedClaim, sharedRelease, claimsElsewhere } from './claims.js';
import { nextTicketsFrom } from './next-ranking.ts';
import { buildWorkGraph, leaseActive, readinessOf } from './work-graph.ts';
export { isFinished, readinessOf } from './work-graph.ts';

export { TICKET_KINDS, PRIORITY_RANK } from './planning-types.ts';
const DEFAULT_LEASE_MINUTES = 60;

/** Load canonical project records, then use the pure shared graph. */
export async function workGraph(p) {
  const tickets = await p.tickets.list({ limit: Infinity });
  const relations = await p.relations.list();
  return buildWorkGraph(tickets, relations, await designModel(p, tickets));
}

/** Shared typed ranker; the legacy IO modules provide the narrow loader. */
export async function nextTickets(p, options) {
  return nextTicketsFrom({
    graph: () => workGraph(p),
    resolveTicket: ref => p.resolveTicket(ref),
    claimsElsewhere: async now => new Set((await claimsElsewhere(p, now)).keys()),
    ticketKey: ticket => p.ticketKey ? p.ticketKey(ticket) : null,
  }, options);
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
