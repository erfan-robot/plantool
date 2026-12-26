import { type CliOptions, type FlagValue, one } from "./cli-arguments.ts";
import { ValidationError } from "./errors.ts";

export function optionText(
  value: FlagValue | undefined,
  flag: string,
  last = false,
): string | undefined {
  const candidate = last ? one(value) : value;
  if (candidate === undefined || typeof candidate === "string") {
    return candidate;
  }
  throw new ValidationError(`Expected a single text value for ${flag}`);
}
export const scalarOption = (opts: CliOptions, name: string) =>
  optionText(opts[name], "--" + name);
export const lastOption = (opts: CliOptions, name: string) =>
  optionText(opts[name], "--" + name, true);
export function numberOption(
  opts: CliOptions,
  name: string,
  fallback: number,
  last = false,
): number {
  const raw = optionText(opts[name], "--" + name, last);
  return raw === undefined ? fallback : Number(raw);
}
