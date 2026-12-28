// Publish only generated graph metadata and diagrams, never context source.
const source = "dist/architecture", target = "dist/plantool-pages/architecture";
const names = [
  "architecture.html",
  "architecture.json",
  "architecture.svg",
  "modules.puml",
  "files.puml",
];
await Deno.mkdir(target, { recursive: true });
for (const n of names) {
  const input = source + "/" + n;
  const stat = await Deno.lstat(input);
  if (!stat.isFile || stat.isSymlink) {
    throw Error("Invalid generated architecture artifact");
  }
  await Deno.copyFile(input, target + "/" + n);
}
const page = "dist/plantool-pages/index.html";
const html = await Deno.readTextFile(page);
const link =
  '<nav data-architecture-link style="padding:14px 20px"><a href="./architecture/architecture.html">Current project architecture ↗</a></nav>';
const next = html.includes("data-architecture-link")
  ? html
  : html.replace(/<body(?:\s[^>]*)?>/, (m) => m + link);
if (!next.includes("data-architecture-link")) {
  throw Error("Could not link generated architecture");
}
await Deno.writeTextFile(page, next);
