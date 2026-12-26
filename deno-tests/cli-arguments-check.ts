import {
  type CliArguments,
  type FlagAtom,
  type FlagValue,
  items,
  json,
  labels,
  one,
  parse,
} from "../src/cli-arguments.ts";

function check() {
  const parsed: CliArguments = parse(["--force", "--title", "work"]);
  const title: FlagValue | undefined = parsed.opts.title;
  const last: FlagAtom | undefined = one(title);
  const words: string[] | undefined = labels(parsed.opts.labels);
  const sentences: string[] | undefined = items(parsed.opts.accept);
  const schema: unknown = json(parsed.opts.schema, "--schema");
  // @ts-expect-error a numeric argv value is not a CLI argument
  parse([42]);
  // @ts-expect-error the lexical layer cannot invent numeric option values
  parsed.opts.limit = 42;
  // @ts-expect-error repeated values must be narrowed first
  const arbitraryText: string = parsed.opts.title;
  // @ts-expect-error parsing JSON does not assert a schema shape
  const arbitrarySchema: { name: string } = json("{}", "--schema");
  void [last, words, sentences, schema, arbitraryText, arbitrarySchema];
}
void check;
