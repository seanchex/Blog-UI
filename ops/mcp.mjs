// Optional stateless Streamable HTTP server. Never publish its port.
import { createServer } from "node:http";
import { open, readdir } from "node:fs/promises";
import { constants } from "node:fs";
import { timingSafeEqual, createHash } from "node:crypto";
const dir = process.env.DOCUMENTS_DIR || "/documents";
const hash = (x) => createHash("sha256").update(x).digest();
const key = process.env.MCP_TOKEN;
if (!key || key.length < 24)
  throw Error("Set a random MCP_TOKEN of 24+ characters");
const schema = (k) => ({
  type: "object",
  properties: k ? { [k]: { type: "string" } } : {},
  required: k ? [k] : [],
  additionalProperties: false,
});
const tools = [
  {
    name: "web_search",
    description: "通过 Brave Search 搜索网页，需服务端配置 BRAVE_API_KEY",
    inputSchema: schema("query"),
  },
  {
    name: "list_documents",
    description: "列出只读目录中的 Markdown 和文本文件",
    inputSchema: schema(),
  },
  {
    name: "read_document",
    description: "读取文件名指定的文档，最大 128 KiB",
    inputSchema: schema("filename"),
  },
];
const valid = (name) =>
  typeof name === "string" && /^[^./\\\0][^/\\\0]*\.(md|txt)$/iu.test(name);
async function call(name, args) {
  if (name === "web_search") {
    if (!process.env.BRAVE_API_KEY) throw Error("缺少 BRAVE_API_KEY");
    if (
      typeof args.query !== "string" ||
      !args.query.trim() ||
      args.query.length > 300
    )
      throw Error("请输入 1–300 字的查询");
    const url = new URL("https://api.search.brave.com/res/v1/web/search");
    url.searchParams.set("q", args.query);
    url.searchParams.set("count", "5");
    const r = await fetch(url, {
      headers: {
        "X-Subscription-Token": process.env.BRAVE_API_KEY,
        Accept: "application/json",
      },
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    });
    if (!r.ok) throw Error("搜索 HTTP " + r.status);
    return JSON.stringify(
      (await r.json()).web?.results?.map(({ title, url, description }) => ({
        title,
        url,
        description,
      })) || [],
    );
  }
  if (name === "list_documents")
    return JSON.stringify(
      (await readdir(dir, { withFileTypes: true }))
        .filter((x) => x.isFile() && valid(x.name))
        .map((x) => x.name)
        .slice(0, 500),
    );
  if (name !== "read_document" || !valid(args.filename))
    throw Error("工具或文件名无效");
  const f = await open(
    dir + "/" + args.filename,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const st = await f.stat();
    if (!st.isFile() || st.size > 131072)
      throw Error("仅支持 128 KiB 以内的普通文件");
    return (await f.readFile("utf8")).slice(0, 131072);
  } finally {
    await f.close();
  }
}
createServer(async (req, res) => {
  if (
    req.headers.origin ||
    !timingSafeEqual(
      hash(req.headers.authorization || ""),
      hash("Bearer " + key),
    )
  )
    return res.writeHead(401).end();
  if (req.url !== "/mcp" || req.method !== "POST")
    return res.writeHead(405).end();
  try {
    let body = "";
    req.setEncoding("utf8");
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 16000) return res.writeHead(413).end();
    }
    const { id, method, params } = JSON.parse(body);
    if (id === undefined) return res.writeHead(202).end();
    res.setHeader("Content-Type", "application/json");
    let result;
    if (method === "initialize")
      result = {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "NanoWhale", version: "1.0" },
      };
    else if (method === "ping") result = {};
    else if (method === "tools/list") result = { tools };
    else if (method === "tools/call") {
      try {
        result = {
          content: [
            {
              type: "text",
              text: await call(params.name, params.arguments || {}),
            },
          ],
        };
      } catch (e) {
        result = {
          isError: true,
          content: [
            {
              type: "text",
              text: e.code ? "无法读取文档，请检查名称和权限" : e.message,
            },
          ],
        };
      }
    } else
      return res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: "Method not found" },
        }),
      );
    res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
  } catch {
    res.writeHead(400).end();
  }
}).listen(
  Number(process.env.MCP_PORT || 8090),
  process.env.MCP_HOST || "0.0.0.0",
);
