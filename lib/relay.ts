import { z } from "zod";
const config = z.object({
  endpoint: z.string().url(),
  key: z.string().max(2048).default(""),
  model: z.string().max(256).default(""),
  temperature: z.number().min(0).max(2).default(0.7),
  max_tokens: z.number().int().min(1).max(65536).default(2048),
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant", "system"]),
        content: z.string(),
      }),
    )
    .default([]),
  name: z.string().default(""),
  args: z.record(z.string(), z.unknown()).default({}),
});
async function bounded(res: Response) {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let out = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return out;
      out += value;
      if (out.length > 2000000) throw Error("响应超过限制");
    }
  } finally {
    await reader.cancel();
  }
}
export async function relay(
  action: string,
  input: unknown,
  signal: AbortSignal,
) {
  const c = config.parse(input),
    mcp = ["list", "call"].includes(action);
  const url = new URL(c.endpoint);
  const allowed = (process.env[mcp ? "MCP_ENDPOINTS" : "LLM_ENDPOINTS"] || "")
    .split(",")
    .map((x) => x.trim());
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !allowed.includes(url.href)
  )
    throw Error("接口未在服务器完整 URL 白名单中");
  const headers = new Headers({
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  });
  const trusted = mcp && process.env.LOCAL_MCP_URL === url.href;
  const bearer = trusted ? process.env.LOCAL_MCP_TOKEN : c.key;
  if (bearer) headers.set("Authorization", "Bearer " + bearer);
  const timeout = AbortSignal.any([
    signal,
    AbortSignal.timeout(action === "chat" ? 180000 : 30000),
  ]);
  async function send(body?: unknown) {
    const res = await fetch(url, {
      headers,
      method: body ? "POST" : "GET",
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
      redirect: "error",
      signal: timeout,
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw Error(
        "上游 HTTP " +
          res.status +
          ([401, 403].includes(res.status)
            ? "，检查 Bearer 凭据"
            : "，检查路径、模型或参数"),
      );
    }
    return res;
  }
  if (!mcp) {
    url.pathname =
      url.pathname.replace(/\/$/, "") +
      (action === "test" ? "/models" : "/chat/completions");
    if (action === "test")
      return Response.json(JSON.parse(await bounded(await send())));
    const res = await send({
      model: c.model,
      temperature: c.temperature,
      max_tokens: c.max_tokens,
      messages: c.messages,
      stream: true,
    });
    if (!res.headers.get("content-type")?.includes("text/event-stream")) {
      await res.body?.cancel();
      throw Error("上游未返回 SSE");
    }
    return new Response(res.body, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
        "X-Accel-Buffering": "no",
      },
    });
  }
  async function rpc(id: number, method: string, params: object) {
    const res = await send({ jsonrpc: "2.0", id, method, params });
    const sid = res.headers.get("mcp-session-id");
    if (sid) headers.set("Mcp-Session-Id", sid);
    function result(obj: any) {
      if (obj.error) throw Error(String(obj.error.message).slice(0, 500));
      if (obj.id !== id || !obj.result) throw Error("MCP 响应无效");
      return obj.result;
    }
    if (!res.headers.get("content-type")?.includes("text/event-stream"))
      return result(JSON.parse(await bounded(res)));
    const r = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "",
      size = 0;
    try {
      while (true) {
        const { done, value } = await r.read();
        if (done) throw Error("MCP 流提前结束");
        size += value.length;
        if (size > 2000000) throw Error("响应过大");
        const parts = (buf + value).split(/\r?\n\r?\n/);
        buf = parts.pop()!;
        for (const part of parts) {
          const line = part
            .split(/\r?\n/)
            .filter((x) => x.startsWith("data:"))
            .map((x) => x.slice(5))
            .join("\n");
          if (line) {
            const obj = JSON.parse(line);
            if (obj.id === id) return result(obj);
          }
        }
      }
    } finally {
      await r.cancel();
    }
  }
  const init = await rpc(1, "initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "Blog-UI", version: "1" },
  });
  headers.set("MCP-Protocol-Version", init.protocolVersion);
  await (
    await send({ jsonrpc: "2.0", method: "notifications/initialized" })
  ).body?.cancel();
  if (action === "call")
    return Response.json(
      await rpc(2, "tools/call", { name: c.name, arguments: c.args }),
    );
  const tools = [];
  let cursor;
  for (let i = 0; i < 10; i++) {
    const page = await rpc(i + 2, "tools/list", cursor ? { cursor } : {});
    tools.push(...page.tools);
    cursor = page.nextCursor;
    if (!cursor) break;
  }
  return Response.json({ tools });
}
