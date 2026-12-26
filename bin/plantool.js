#!/usr/bin/env -S deno run --no-config --no-lock --no-npm --no-remote --allow-read --allow-write --allow-env --allow-sys --allow-run=git --allow-net=127.0.0.1,localhost
// Compatibility launch path. The canonical CLI is strict TypeScript.
import { runCli } from "./plantool.ts";
await runCli(Deno.args);
