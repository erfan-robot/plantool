// Optional local browser launch. Platform-specific command selection is pure;
// only the explicitly requested --open path launches a child process.
import { spawn } from "node:child_process";

export interface BrowserCommand {
  file: string;
  args: string[];
}
export function browserCommand(
  url: string,
  platform = process.platform,
): BrowserCommand {
  // The server supplies a generated loopback URL. Reject arbitrary strings
  // before they can become shell arguments on Windows.
  const match = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(url);
  if (!match || Number(match[1]) > 65535) {
    throw new Error("Expected a local server URL");
  }
  if (platform === "darwin") return { file: "open", args: [url] };
  if (platform === "win32") {
    return { file: "cmd", args: ["/c", "start", "", url] };
  }
  return { file: "xdg-open", args: [url] };
}
export function openBrowser(url: string): void {
  const { file, args } = browserCommand(url);
  try {
    const child = spawn(file, args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.on("error", () => {});
    child.unref();
  } catch {
    // The local URL is printed even when the optional launcher is unavailable
    // or the Deno process has no permission to run it.
  }
}
