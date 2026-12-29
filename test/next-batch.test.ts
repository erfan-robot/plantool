import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  batchBytes,
  initProject,
  nextBatch,
  type NextBatchOptions,
  openProject,
  unpackBatch,
} from "../src/index.ts";
import { malformed, present } from "./typed-fixtures.ts";

test("next batch preserves canonical priority, readiness, sibling context and exclusions without writes", async (t) => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "plantool batch "));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  await initProject({ cwd, key: "BCH" });
  const p = await openProject({ cwd });
  const parent = await p.tickets.create({
    title: "Shared feature",
    kind: "feature",
    priority: "high",
    status: "todo",
  });
  const a = await p.tickets.create({
    title: "A",
    parentId: parent.id,
    description: "First requirement",
  });
  const b = await p.tickets.create({
    title: "B",
    parentId: parent.id,
    description: "Second requirement",
  });
  const blocked = await p.tickets.create({
    title: "Blocked successor",
    priority: "urgent",
  });
  await p.relations.add(a.id, blocked.id, "blocks");
  const other = await p.tickets.create({ title: "Unrelated", priority: "low" });
  const before = await p.tickets.list({ limit: Infinity });
  const all = await p.next({ limit: Infinity });
  assert.deepEqual(all.map((x) => x.id), [a.id, b.id, other.id]);
  const result = await nextBatch(p, { limit: 10, budget: 24000 });
  assert.deepEqual(result.batches.map((x) => x.items.map((i) => i.row.id)), [[
    a.id,
    b.id,
  ], [other.id]]);
  assert.equal(result.readyCount, 3);
  assert.equal(result.batches[0].records.tickets.length, 1);
  assert.ok(
    result.batches.every((b, i) =>
      batchBytes(b) === result.batchBytes[i] && batchBytes(b) <= result.budget
    ),
  );
  for (const entry of result.batches.flatMap(unpackBatch)) {
    assert.deepEqual(
      entry.context,
      await p.context(entry.row.id, { budget: 24000 }),
    );
  }
  const excluded = await nextBatch(p, {
    limit: 1,
    exclude: [present(p.ticketKey(a)), "unknown"],
  });
  assert.deepEqual(
    excluded.batches.flatMap((x) => x.items.map((i) => i.row.id)),
    [b.id],
  );
  assert.deepEqual(excluded.excluded.map((x) => x.id), [a.id]);
  assert.deepEqual(excluded.unmatchedExclusions, ["unknown"]);
  assert.equal(excluded.remainingReady, 1);
  assert.equal(excluded.readyCount, 3);
  assert.deepEqual(await p.tickets.list({ limit: Infinity }), before);
  // Actual CLI matches the library projection and unchanged normal next.
  const cli = fileURLToPath(new URL("../bin/plantool.ts", import.meta.url));
  const resultCli = spawnSync(process.execPath, [
    cli,
    "next",
    "batch",
    "--limit",
    "10",
    "--exclude",
    present(p.ticketKey(a)),
    "--format",
    "json",
  ], { cwd, encoding: "utf8" });
  assert.equal(resultCli.status, 0, resultCli.stderr);
  assert.deepEqual(
    JSON.parse(resultCli.stdout),
    JSON.parse(
      JSON.stringify(
        await nextBatch(p, { limit: 10, exclude: [present(p.ticketKey(a))] }),
      ),
    ),
  );
  const legacy = spawnSync(process.execPath, [
    cli,
    "next",
    "--limit",
    "10",
    "--format",
    "json",
  ], { cwd, encoding: "utf8" });
  assert.equal(legacy.status, 0, legacy.stderr);
  assert.deepEqual(JSON.parse(legacy.stdout), all);
  assert.ok(
    !result.batches.flatMap((x) => x.items).some((i) =>
      i.row.id === blocked.id
    ),
  );
});
test("next batch reports too-small budgets, ignores blocked children and refuses invalid or changing results", async (t) => {
  const cwd = await fs.mkdtemp(
    path.join(os.tmpdir(), "plantool batch budget "),
  );
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  await initProject({ cwd, key: "BUD" });
  const p = await openProject({ cwd });
  const a = await p.tickets.create({
    title: "A",
    description: "A long specification " + "α".repeat(900),
  });
  const b = await p.tickets.create({
    title: "B",
    description: "Another requirement",
  });
  const small = await nextBatch(p, { limit: 10, budget: 512 });
  assert.equal(small.batches.length, 0);
  assert.deepEqual(small.deferred.map((x) => x.row.id), [a.id, b.id]);
  assert.ok(
    small.deferred.every((x) =>
      x.reason === "context-budget" && (x.minimumBytes ?? 0) > 512
    ),
  );
  const big = await nextBatch(p, { limit: 10, budget: 24000 });
  const cap = big.batchBytes[0];
  const within = await nextBatch(p, { limit: 10, budget: cap });
  assert.ok(within.batches.every((p) => batchBytes(p) <= cap));
  const huge = await p.tickets.create({
    title: "Huge",
    description: "α".repeat(20000),
  });
  const truncated = await nextBatch(p, { limit: 10, budget: 24000 });
  assert.equal(
    truncated.deferred.find((x) => x.row.id === huge.id)?.reason,
    "context-truncated",
  );
  for (
    const option of [
      null,
      [],
      { limit: 0 },
      { limit: 101 },
      { budget: 511 },
      { budget: 1048577 },
      { exclude: "x" },
      { exclude: [3] },
    ]
  ) {
    await assert.rejects(
      () => nextBatch(p, malformed<NextBatchOptions>(option)),
      { code: "VALIDATION" },
    );
  }
  let calls = 0;
  const host = {
    next: async (opts?: Parameters<typeof p.next>[0]) =>
      ++calls === 1 ? await p.next(opts) : [],
    context: p.context,
  };
  await assert.rejects(() => nextBatch(host, { limit: 1 }), {
    code: "CONFLICT",
  });
});
