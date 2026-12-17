import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const token = randomUUID();
const app = spawn(process.execPath, ["ops/mcp.mjs"], {
  env: {
    ...process.env,
    MCP_PORT: "39213",
    MCP_HOST: "127.0.0.1",
    MCP_TOKEN: token,
    DOCUMENTS_DIR: process.cwd(),
    BRAVE_API_KEY: "",
  },
});
async function run(name, args = {}, key = token) {
  const res = await fetch("http://127.0.0.1:39213/mcp", {
    method: "POST",
    headers: { Authorization: "Bearer " + key },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  if (!res.ok) return res.status;
  return (await res.json()).result;
}
try {
  for (let i = 0; i < 30; i++) {
    if (await run("list_documents").catch(() => null)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(await run("list_documents", {}, "bad"), 401);
  assert.match((await run("list_documents")).content[0].text, /README.md/);
  assert.match(
    (await run("read_document", { filename: "README.md" })).content[0].text,
    /Blog-UI/,
  );
  assert((await run("read_document", { filename: "../README.md" })).isError);
  assert((await run("web_search", { query: "test" })).isError);
  console.log("MCP tests passed");
} finally {
  app.kill();
}
