import { createMcpHandler, type RpcResponse } from "../src/mcp.ts";
import type { Project } from "../src/index.d.ts";
async function check(p: Project) {
  const handle = createMcpHandler(p, { agent: "Dot" });
  const result: RpcResponse | null = await handle({
    jsonrpc: "2.0",
    id: 1,
    method: "ping",
  });
  if (result && "error" in result) {
    const code: number = result.error.code;
    void code;
  }
  // @ts-expect-error agent identity must be a string
  createMcpHandler(p, { agent: 42 });
}
void check;
