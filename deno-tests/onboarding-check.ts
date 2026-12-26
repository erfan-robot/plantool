import { onboardText } from "../src/onboard.ts";
import { guide, GUIDE_TOPICS, type GuideTopic } from "../src/guide.ts";
import {
  type PackageMetadata,
  packageMetadata,
  versionText,
} from "../src/runtime-metadata.ts";
import {
  type BrowserCommand,
  browserCommand,
} from "../src/browser-platform.ts";

function check() {
  const text: string = onboardText();
  const topic: GuideTopic = "setup";
  const setup: string | null = guide(topic);
  const pkg: PackageMetadata = packageMetadata();
  const spec: BrowserCommand = browserCommand("http://127.0.0.1:4000", "win32");
  // @ts-expect-error version must be text
  versionText({ name: "plantool", version: 42 });
  // @ts-expect-error immutable topic registry
  GUIDE_TOPICS.push("setup");
  void [text, setup, pkg, spec];
}
void check;
