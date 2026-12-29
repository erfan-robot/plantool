import assert from "node:assert/strict";
import {
  collectRoadmap,
  collectTimeline,
  publicSnapshot,
  renderPage,
  writePublicPage,
} from "../tools/export-pages.ts";
import { initProject, openProject } from "../src/index.ts";
import type { Project } from "../src/index.ts";
import { publishArchitectureReports } from "../tools/architecture-pages.ts";

Deno.test("public roadmap exports validated hierarchy, readiness and references, never raw records", async () => {
  const cwd = await Deno.makeTempDir({ prefix: "plantool-pages-" });
  const output = cwd + "/site";
  try {
    await initProject({ cwd, name: "Example", key: "DEMO" });
    const p: Project = await openProject({ cwd });
    await p.saveConfig({
      ...p.config,
      checks: { quick: "SECRET_CHECK_COMMAND" },
    });
    const parent = await p.tickets.create({
      title: "Public feature",
      kind: "feature",
      description: "PRIVATE_DESCRIPTION",
    });
    const first = await p.tickets.create({
      title: "<script>alert(1)</script>",
      parentId: parent.id,
      description: "PRIVATE_CHILD_DESCRIPTION",
    });
    const dependency = await p.tickets.create({ title: "Public blocker" });
    await p.relations.add(dependency.id, first.id, "blocks");
    const priv = await p.tickets.create({
      title: "PRIVATE_TICKET",
      labels: ["private"],
    });
    await p.tickets.create({ title: "PRIVATE_DESCENDANT", parentId: priv.id });
    await p.relations.add(priv.id, first.id, "blocks");
    await p.comments.add(first.id, {
      body: "PRIVATE_COMMENT",
      author: "PRIVATE_AUTHOR",
    });
    const sha = "0123456789abcdef0123456789abcdef01234567";
    const date = new Date("2026-12-25T13:00:00Z");
    const rows = await collectRoadmap(p);
    const snapshot = publicSnapshot(
      rows,
      sha,
      date,
      await p.next({
        limit: Infinity,
        now: date.getTime(),
        includeSharedClaims: false,
      }),
    );
    assert.equal(snapshot.tickets.length, 3);
    const published = snapshot.tickets.find((t) =>
      t.key === p.ticketKey(first)
    )!;
    assert.equal(published.depth, 1);
    assert.equal(published.hiddenBlockers, 1);
    assert.equal(published.blockers.length, 1);
    assert.equal(published.ready, false);
    assert.deepEqual(snapshot.next.map((n) => n.anchor), [
      snapshot.tickets.find((t) => t.key === p.ticketKey(dependency))!.anchor,
    ]);
    const page = renderPage(snapshot);
    assert.ok(page.includes('data-revision="' + sha + '"'));
    assert.ok(page.includes("2026-12-25T13:00:00.000Z"));
    assert.ok(page.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
    for (
      const forbidden of [
        "<script>alert(1)",
        "PRIVATE_DESCRIPTION",
        "PRIVATE_CHILD_DESCRIPTION",
        "PRIVATE_TICKET",
        "PRIVATE_DESCENDANT",
        "PRIVATE_COMMENT",
        "PRIVATE_AUTHOR",
        "SECRET_CHECK_COMMAND",
        first.id,
        cwd,
      ]
    ) assert.ok(!page.includes(forbidden), forbidden);
    assert.throws(
      () => publicSnapshot(rows, '"><script>', date, []),
      /Invalid Git revision/,
    );
    const script = /<script>([\s\S]*?)<\/script>/.exec(page)![1];
    assert.doesNotThrow(() => new Function(script));
    assert.equal(await writePublicPage(p, output, sha, date), 3);
    assert.equal(await Deno.readTextFile(output + "/index.html"), page);
    const files = [];
    for await (const item of Deno.readDir(output)) files.push(item.name);
    assert.deepEqual(files.sort(), [".nojekyll", "index.html"]);
    await Deno.writeTextFile(output + "/unrelated.txt", "do not upload");
    await assert.rejects(
      () => writePublicPage(p, output, sha, date),
      /Unexpected file/,
    );
  } finally {
    await Deno.remove(cwd, { recursive: true });
  }
});

Deno.test("public Next list follows canonical ranking and omits private candidates and raw reasons", async () => {
  const cwd = await Deno.makeTempDir({ prefix: "plantool-next-" });
  try {
    await initProject({ cwd, name: "Example", key: "DEMO" });
    const p: Project = await openProject({ cwd });
    const normal = await p.tickets.create({ title: "Normal task" });
    const high = await p.tickets.create({
      title: "<Priority & work>",
      priority: "high",
    });
    const privateParent = await p.tickets.create({
      title: "PRIVATE_PARENT",
      labels: ["private"],
      priority: "urgent",
    });
    await p.tickets.create({
      title: "PRIVATE_NEXT_CHILD",
      parentId: privateParent.id,
    });
    await p.tickets.create({
      title: "PRIVATE_NEXT_ITEM",
      labels: ["confidential"],
      priority: "urgent",
    });
    const blocked = await p.tickets.create({
      title: "Blocked leaf",
      priority: "urgent",
    });
    await p.relations.add(normal.id, blocked.id, "blocks");
    const feature = await p.tickets.create({
      title: "Feature in planning",
      kind: "feature",
    });
    const date = new Date();
    const rows = await collectRoadmap(p);
    const ranked = await p.next({
      limit: Infinity,
      now: date.getTime(),
      includeSharedClaims: false,
    });
    assert.ok(
      ranked.some((item) => item.id !== normal.id && item.id !== high.id),
      "fixture includes hidden candidates",
    );
    const snapshot = publicSnapshot(rows, null, date, ranked);
    const publicKeys = new Map(snapshot.tickets.map((t) => [t.anchor, t.key]));
    assert.deepEqual(snapshot.next.map((n) => publicKeys.get(n.anchor)), [
      p.ticketKey(high),
      p.ticketKey(normal),
    ]);
    const page = renderPage(snapshot);
    const nextPanel =
      page.match(/<section class="next-panel"[\s\S]*?<\/section>/)![0];
    assert.ok(nextPanel.includes("Next up"));
    assert.ok(nextPanel.includes("&lt;Priority &amp; work&gt;"));
    assert.ok(
      nextPanel.indexOf(p.ticketKey(high)!) <
        nextPanel.indexOf(p.ticketKey(normal)!),
    );
    for (const n of snapshot.next) {
      assert.ok(nextPanel.includes('href="#' + n.anchor + '"'));
    }
    for (
      const forbidden of [
        "PRIVATE_PARENT",
        "PRIVATE_NEXT_CHILD",
        "PRIVATE_NEXT_ITEM",
        "Blocked leaf",
        "Feature in planning",
        high.id,
        normal.id,
        feature.id,
      ]
    ) assert.ok(!nextPanel.includes(forbidden), forbidden);
    assert.ok(
      renderPage(publicSnapshot(rows, null, date, [])).includes(
        "No public tickets are currently ready to start.",
      ),
    );
    assert.equal(
      await writePublicPage(p, cwd + "/site", null, date),
      snapshot.tickets.length,
    );
    assert.equal(await Deno.readTextFile(cwd + "/site/index.html"), page);
  } finally {
    await Deno.remove(cwd, { recursive: true });
  }
});

Deno.test("public waiting categories and unblocking links reflect canonical readiness without private identities", async () => {
  const cwd = await Deno.makeTempDir({ prefix: "plantool-public-blockers-" });
  try {
    await initProject({ cwd, key: "SAFE" });
    const p = await openProject({ cwd });
    const blocker = await p.tickets.create({ title: "Public prerequisite" });
    const parent = await p.tickets.create({ title: "Public parent" });
    const leaf = await p.tickets.create({
      title: "Public leaf",
      parentId: parent.id,
    });
    const privateBlocker = await p.tickets.create({
      title: "SECRET_BLOCKER_NAME",
      labels: ["private"],
    });
    await p.relations.add(blocker.id, parent.id, "blocks");
    await p.relations.add(privateBlocker.id, leaf.id, "blocks");
    const reserved = await p.tickets.create({ title: "Reserved" });
    await p.tickets.update(reserved.id, {
      status: "in_progress",
      assignee: {
        agent: "SECRET_AGENT_NAME",
        claimedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
      },
    });
    const plan = await p.tickets.create({ kind: "feature", title: "Planning" });
    const { decision } = await p.decisions.ask("Public decision", {
      owner: "human",
      options: ["A"],
    });
    const rows = await collectRoadmap(p);
    const snapshot = publicSnapshot(
      rows,
      null,
      new Date(),
      await p.next({ limit: Infinity, includeSharedClaims: false }),
    );
    const find = (id: string) =>
      snapshot.tickets.find((t) =>
        t.key === rows.find((r) => r.id === id)?.key
      )!;
    assert.equal(find(leaf.id).ready, false);
    assert.deepEqual(find(leaf.id).reasons, ["Dependency"]);
    assert.equal(find(leaf.id).hiddenBlockers, 1);
    assert.deepEqual(find(blocker.id).unblocks, [
      find(parent.id).anchor,
      find(leaf.id).anchor,
    ]);
    assert.ok(find(parent.id).reasons.includes("Open child work"));
    assert.deepEqual(find(reserved.id).reasons, ["Active reservation"]);
    assert.deepEqual(find(plan.id).reasons, ["Planning"]);
    assert.ok(find(decision.id).reasons.includes("Human decision required"));
    const page = renderPage(snapshot);
    for (
      const forbidden of [
        privateBlocker.id,
        "SECRET_BLOCKER_NAME",
        "SECRET_AGENT_NAME",
        leaf.id,
        decision.id,
      ]
    ) assert.ok(!page.includes(forbidden), forbidden);
    assert.match(page, /Not ready: Dependency/);
    assert.match(page, /Unblocks <a/);
    const unknown = structuredClone(rows);
    const row = unknown.find((r) => r.id === leaf.id)!;
    row.readyReasons = ["UNKNOWN_PRIVATE_REASON"];
    assert.ok(
      renderPage(publicSnapshot(unknown, null, new Date(), [])).includes(
        "Other readiness requirement",
      ),
    );
    assert.ok(
      !renderPage(publicSnapshot(unknown, null, new Date(), [])).includes(
        "UNKNOWN_PRIVATE_REASON",
      ),
    );
  } finally {
    await Deno.remove(cwd, { recursive: true });
  }
});

Deno.test("public completion timeline follows canonical chronology, labels legacy estimates and never publishes outcomes", async () => {
  const cwd = await Deno.makeTempDir({ prefix: "plantool-public-timeline-" });
  try {
    await initProject({ cwd, key: "HIST" });
    const p = await openProject({ cwd });
    const milestone = await p.tickets.create({
      title: "<Public milestone>",
      kind: "feature",
      status: "done",
    });
    const recent = await p.tickets.create({
      title: "Recent delivery",
      status: "done",
      description: "HIDDEN_DESCRIPTION",
    });
    const secret = await p.tickets.create({
      title: "HIDDEN_MILESTONE",
      kind: "feature",
      status: "done",
      labels: ["confidential"],
    });
    const descendant = await p.tickets.create({
      title: "HIDDEN_HISTORY_CHILD",
      parentId: secret.id,
      status: "done",
    });
    const cancelled = await p.tickets.create({
      title: "Cancelled task",
      status: "cancelled",
    });
    async function date(
      id: string,
      completedAt: string | null,
      updatedAt: string,
    ) {
      const file = p.dir + "/tickets/" + id.slice(0, 2) + "/" + id + ".json";
      const r = JSON.parse(await Deno.readTextFile(file));
      if (completedAt) r.completedAt = completedAt;
      else delete r.completedAt;
      r.updatedAt = updatedAt;
      r.outcome = {
        summary: "HIDDEN_OUTCOME",
        verifiedBy: "HIDDEN_VERIFIER",
        changedFiles: ["HIDDEN_FILE.ts"],
      };
      await Deno.writeTextFile(file, JSON.stringify(r));
    }
    await date(milestone.id, "2026-12-20T12:00:00Z", "2026-12-24T12:00:00Z");
    await date(recent.id, null, "2026-12-21T12:00:00Z");
    await date(secret.id, "2026-12-23T12:00:00Z", "2026-12-23T12:00:00Z");
    await date(descendant.id, "2026-12-24T12:00:00Z", "2026-12-24T12:00:00Z");
    const fresh = await openProject({ cwd });
    const rows = await collectRoadmap(fresh),
      complete = await collectTimeline(fresh);
    assert.deepEqual(complete.map((t) => t.id), [
      descendant.id,
      secret.id,
      recent.id,
      milestone.id,
    ]);
    const now = new Date("2026-12-26T12:00:00Z");
    const snapshot = publicSnapshot(
      rows,
      null,
      now,
      await fresh.next({
        limit: Infinity,
        includeSharedClaims: false,
        now: now.getTime(),
      }),
      complete,
    );
    const anchors = new Map(snapshot.tickets.map((t) => [t.anchor, t.key]));
    assert.deepEqual(
      snapshot.timeline.map((t) => [anchors.get(t.anchor), t.estimated]),
      [[fresh.ticketKey(recent), true], [fresh.ticketKey(milestone), false]],
    );
    const page = renderPage(snapshot);
    const panel = page.match(
      /<section class="next-panel timeline-panel"[\s\S]*?<\/section>/,
    )![0];
    assert.match(panel, /Completed milestones/);
    assert.match(panel, /&lt;Public milestone&gt;/);
    assert.match(panel, /2026-12-21.*estimated/);
    assert.ok(panel.includes('datetime="2026-12-20T12:00:00.000Z"'));
    const recentPanel = panel.slice(panel.indexOf("Recent completions"));
    assert.ok(
      recentPanel.indexOf("Recent delivery") <
        recentPanel.indexOf("Public milestone"),
    );
    for (
      const forbidden of [
        secret.id,
        descendant.id,
        milestone.id,
        recent.id,
        cancelled.id,
        "HIDDEN_MILESTONE",
        "HIDDEN_HISTORY_CHILD",
        "HIDDEN_OUTCOME",
        "HIDDEN_VERIFIER",
        "HIDDEN_FILE",
        "HIDDEN_DESCRIPTION",
      ]
    ) assert.ok(!page.includes(forbidden), forbidden);
    assert.ok(!panel.includes("Cancelled task"));
    await writePublicPage(fresh, cwd + "/site", null, now);
    assert.equal(await Deno.readTextFile(cwd + "/site/index.html"), page);
  } finally {
    await Deno.remove(cwd, { recursive: true });
  }
});

Deno.test("public architecture and quality reports use the same revision and explicit allowlists", async () => {
  const temp = await Deno.makeTempDir({ prefix: "plantool-reports-" });
  const a = temp + "/architecture",
    q = temp + "/quality",
    site = temp + "/site";
  const sha = "a".repeat(40);
  try {
    await Promise.all([a, q, site].map((path) => Deno.mkdir(path)));
    for (
      const name of [
        "architecture.html",
        "architecture.svg",
        "files.puml",
        "modules.puml",
      ]
    ) {
      await Deno.writeTextFile(a + "/" + name, "public");
    }
    await Deno.writeTextFile(
      a + "/architecture.json",
      JSON.stringify({ revision: sha }),
    );
    await Deno.writeTextFile(
      q + "/quality.html",
      '<a href="./quality.json">JSON</a>',
    );
    await Deno.writeTextFile(
      q + "/quality.json",
      JSON.stringify({ revision: sha }),
    );
    await Deno.writeTextFile(a + "/context.json", "PRIVATE_RAW_CONTEXT");
    await Deno.writeTextFile(q + "/.quality-output.json", "PRIVATE_MARKER");
    await Deno.writeTextFile(
      site + "/index.html",
      '<html><body><code data-revision="' + sha + '"></code></body></html>',
    );
    await Deno.writeTextFile(site + "/.nojekyll", "");

    await publishArchitectureReports(a, q, site);
    const files = async (path: string) => {
      const result = [];
      for await (const entry of Deno.readDir(path)) result.push(entry.name);
      return result.sort();
    };
    assert.deepEqual(await files(site), [
      ".nojekyll",
      "architecture",
      "index.html",
      "quality",
    ]);
    assert.deepEqual(await files(site + "/architecture"), [
      "architecture.html",
      "architecture.json",
      "architecture.svg",
      "files.puml",
      "modules.puml",
    ]);
    assert.deepEqual(await files(site + "/quality"), [
      "quality.html",
      "quality.json",
    ]);
    const html = await Deno.readTextFile(site + "/index.html");
    assert.ok(html.includes('href="./architecture/architecture.html"'));
    assert.ok(html.includes('href="./quality/quality.html"'));
    await publishArchitectureReports(a, q, site);
    assert.equal(await Deno.readTextFile(site + "/index.html"), html);
    await Deno.writeTextFile(
      q + "/quality.json",
      JSON.stringify({ revision: "b".repeat(40) }),
    );
    await assert.rejects(
      () => publishArchitectureReports(a, q, site),
      /same Git revision/,
    );
    await Deno.writeTextFile(
      q + "/quality.json",
      JSON.stringify({ revision: sha }),
    );
    await Deno.writeTextFile(
      site + "/quality/unapproved.txt",
      "PRIVATE_RECORD",
    );
    await assert.rejects(
      () => publishArchitectureReports(a, q, site),
      /Unexpected file/,
    );
  } finally {
    await Deno.remove(temp, { recursive: true });
  }
});
