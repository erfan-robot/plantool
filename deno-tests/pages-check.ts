import assert from "node:assert/strict";
import { collectRoadmap, publicSnapshot, renderPage, writePublicPage } from "../tools/export-pages.ts";
// @deno-types="../src/index.d.ts"
import { initProject, openProject } from "../src/index.js";
import type { Project } from "../src/index.d.ts";

Deno.test("public roadmap exports validated hierarchy, readiness and references, never raw records", async () => {
  const cwd = await Deno.makeTempDir({ prefix: "plantool-pages-" });
  const output = cwd + "/site";
  try {
    await initProject({ cwd, name: "Example", key: "DEMO" });
    const p: Project = await openProject({ cwd });
    const parent = await p.tickets.create({ title: "Public feature", kind: "feature", description: "PRIVATE_DESCRIPTION" });
    const first = await p.tickets.create({ title: "<script>alert(1)</script>", parentId: parent.id, description: "PRIVATE_CHILD_DESCRIPTION" });
    const dependency = await p.tickets.create({ title: "Public blocker" });
    await p.relations.add(dependency.id, first.id, "blocks");
    const priv = await p.tickets.create({ title: "PRIVATE_TICKET", labels: ["private"] });
    await p.tickets.create({ title: "PRIVATE_DESCENDANT", parentId: priv.id });
    await p.relations.add(priv.id, first.id, "blocks");
    await p.comments.add(first.id, { body: "PRIVATE_COMMENT", author: "PRIVATE_AUTHOR" });
    const sha = "0123456789abcdef0123456789abcdef01234567";
    const date = new Date("2026-12-25T13:00:00Z");
    const rows = await collectRoadmap(p);
    const snapshot = publicSnapshot(rows, sha, date);
    assert.equal(snapshot.tickets.length, 3);
    const published = snapshot.tickets.find(t => t.key === p.ticketKey(first))!;
    assert.equal(published.depth, 1);
    assert.equal(published.hiddenBlockers, 1);
    assert.equal(published.blockers.length, 1);
    assert.equal(published.ready, false);
    const page = renderPage(snapshot);
    assert.ok(page.includes('data-revision="' + sha + '"'));
    assert.ok(page.includes('2026-12-25T13:00:00.000Z'));
    assert.ok(page.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
    for (const forbidden of ["<script>alert(1)", "PRIVATE_DESCRIPTION", "PRIVATE_CHILD_DESCRIPTION", "PRIVATE_TICKET", "PRIVATE_DESCENDANT", "PRIVATE_COMMENT", "PRIVATE_AUTHOR", first.id, cwd]) assert.ok(!page.includes(forbidden), forbidden);
    assert.throws(() => publicSnapshot(rows, '"><script>', date), /Invalid Git revision/);
    const script = /<script>([\s\S]*?)<\/script>/.exec(page)![1];
    assert.doesNotThrow(() => new Function(script));
    assert.equal(await writePublicPage(p, output, sha, date), 3);
    assert.equal(await Deno.readTextFile(output + "/index.html"), page);
    const files = [];
    for await (const item of Deno.readDir(output)) files.push(item.name);
    assert.deepEqual(files.sort(), [".nojekyll", "index.html"]);
    await Deno.writeTextFile(output + "/unrelated.txt", "do not upload");
    await assert.rejects(() => writePublicPage(p, output, sha, date), /Unexpected file/);
  } finally { await Deno.remove(cwd, { recursive: true }); }
});
