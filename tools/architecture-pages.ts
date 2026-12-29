// Publish only generated graph/quality metadata and diagrams, never context source.
const architectureNames = [
  "architecture.html",
  "architecture.json",
  "architecture.svg",
  "modules.puml",
  "files.puml",
] as const;
const qualityNames = ["quality.html", "quality.json"] as const;

async function requireFile(path: string) {
  const stat = await Deno.lstat(path);
  if (!stat.isFile || stat.isSymlink) {
    throw Error("Invalid generated artifact: " + path);
  }
}

async function requireDirectory(path: string) {
  const stat = await Deno.lstat(path);
  if (!stat.isDirectory || stat.isSymlink) {
    throw Error("Unsafe report directory: " + path);
  }
}

async function copyReport(
  source: string,
  target: string,
  names: readonly string[],
) {
  await requireDirectory(source);
  for (const name of names) await requireFile(source + "/" + name);
  await Deno.mkdir(target, { recursive: true });
  await requireDirectory(target);
  for await (const entry of Deno.readDir(target)) {
    if (!entry.isFile || entry.isSymlink || !names.includes(entry.name)) {
      throw Error("Unexpected file in public report directory: " + entry.name);
    }
  }
  for (const name of names) {
    await Deno.copyFile(source + "/" + name, target + "/" + name);
  }
}

async function revision(path: string): Promise<string> {
  await requireFile(path);
  const parsed: unknown = JSON.parse(await Deno.readTextFile(path));
  if (
    !parsed || typeof parsed !== "object" || !("revision" in parsed) ||
    typeof parsed.revision !== "string" ||
    !/^[a-f0-9]{40}$/.test(parsed.revision)
  ) throw Error("Invalid report revision: " + path);
  return parsed.revision;
}

export async function publishArchitectureReports(
  architecture: string,
  quality: string,
  site: string,
) {
  await requireDirectory(site);
  await requireDirectory(architecture);
  await requireDirectory(quality);
  const page = site + "/index.html";
  await requireFile(page);
  const html = await Deno.readTextFile(page);
  const sha = await revision(architecture + "/architecture.json");
  if (await revision(quality + "/quality.json") !== sha) {
    throw Error("Architecture and quality must use the same Git revision");
  }
  const roadmapRevision = /data-revision="([a-f0-9]{40})"/.exec(html)?.[1];
  if (roadmapRevision && roadmapRevision !== sha) {
    throw Error("Roadmap and reports must use the same Git revision");
  }
  for await (const entry of Deno.readDir(site)) {
    const report = ["architecture", "quality"].includes(entry.name);
    if (
      entry.isSymlink ||
      !(report
        ? entry.isDirectory
        : entry.isFile && ["index.html", ".nojekyll"].includes(entry.name))
    ) {
      throw Error(
        "Unexpected file in public artifact directory: " + entry.name,
      );
    }
  }
  const link =
    '<nav data-architecture-link style="padding:14px 20px"><a href="./architecture/architecture.html">Current project architecture ↗</a> · <a href="./quality/quality.html">Code quality / Codequalität ↗</a></nav>';
  const next = html.includes("data-architecture-link")
    ? html.replace(/<nav data-architecture-link[^>]*>[^]*?<\/nav>/, link)
    : html.replace(/<body(?:\s[^>]*)?>/, (m) => m + link);
  if (!next.includes(link)) throw Error("Could not link generated reports");
  await copyReport(architecture, site + "/architecture", architectureNames);
  await copyReport(quality, site + "/quality", qualityNames);
  await Deno.writeTextFile(page, next);
}

if (import.meta.main) {
  await publishArchitectureReports(
    "dist/architecture",
    "dist/quality",
    "dist/plantool-pages",
  );
}
