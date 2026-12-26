// The CLI's lexical boundary. Command-specific validation belongs to the
// command handlers; this layer preserves historical flag spelling and values.
export type FlagAtom = string | true;
export type FlagValue = FlagAtom | FlagAtom[];
export type CliOptions = Record<string, FlagValue | undefined>;
export interface CliArguments {
  opts: CliOptions;
  positional: string[];
}

const switches = new Set([
  "open",
  "force",
  "write",
  "dry-run",
  "optional",
  "evaluation",
  "no-evaluation",
  "files",
  "all",
  "reopen",
  "reversible",
  "irreversible",
  "unmet",
  "undone",
  "required",
  "leaf",
  "clear",
  "ready",
  "blocked",
  "verbose",
  "include-finished",
]);

export function parse(args: readonly string[]): CliArguments {
  // Arbitrary flag names must not read or alter inherited properties.
  const opts: CliOptions = Object.create(null);
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const name = arg.slice(2);
    const next = args[i + 1];
    if (
      switches.has(name) &&
      (name !== "files" || next === undefined || next.startsWith("--"))
    ) {
      opts[name] = true;
      continue;
    }
    if (next === undefined) throw new Error(`Missing value for ${arg}`);
    const key = name.replaceAll("-", "_");
    const previous = opts[key];
    opts[key] = previous === undefined
      ? next
      : [...(Array.isArray(previous) ? previous : [previous]), next];
    i++;
  }
  return { opts, positional };
}

function splitList(
  value: FlagValue | undefined,
  separator: string,
): string[] | undefined {
  if (value === undefined) return undefined;
  return (Array.isArray(value) ? value : [value])
    .flatMap((atom) => String(atom).split(separator))
    .map((item) => item.trim())
    .filter(Boolean);
}

export const labels = (value: FlagValue | undefined): string[] | undefined =>
  splitList(value, ",");

// Sentences may contain commas: separate sentences with semicolons or repeated flags.
export const items = (value: FlagValue | undefined): string[] | undefined =>
  splitList(value, ";");

export function one(value: FlagValue | undefined): FlagAtom | undefined {
  return Array.isArray(value) ? value.at(-1) : value;
}

// A schema argument may also be a shorthand string (e.g. "string"). Return
// unknown so its consumer must validate parsed JSON rather than assume a shape.
export function json(value: FlagValue | undefined, flag: string): unknown {
  if (value === undefined) throw new Error(`Missing ${flag}`);
  const raw = String(value);
  try {
    return JSON.parse(raw);
  } catch (error) {
    if (/^\s*[{[]/.test(raw)) {
      throw new Error(
        `${flag} is not valid JSON: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    return value;
  }
}
