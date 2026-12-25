import { ErrorDetails, ValidationError } from "../src/errors.ts";
import {
  checkId,
  hash,
  stableJson,
  uuidv7,
  validIsoDate,
} from "../src/storage-primitives.ts";
const candidate: unknown = uuidv7();
checkId(candidate);
const id: string = candidate;
const date: unknown = "2026-12-25";
if (validIsoDate(date, true)) {
  const text: string = date;
  void text;
}
const stable: string | undefined = stableJson({ z: 1, a: 2 });
const digest: string = hash(stable ?? "");
const details: ErrorDetails = { id, digest };
const err = new ValidationError("test", details);
// @ts-expect-error digest input must be actual text, not an arbitrary record
hash({ id });
// @ts-expect-error UUID timestamps must be numbers
uuidv7("today");
void err;
