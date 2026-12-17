import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const mock = createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  if (req.url === "/v1/models") return res.end('{"data":[]}');
  const body = JSON.parse(raw);
  if (req.url === "/mcp") {
    assert.equal(req.headers.authorization, "Bearer " + setup);
    if (body.method === "initialize") res.setHeader("Mcp-Session-Id", "abc");
    else assert.equal(req.headers["mcp-session-id"], "abc");
    const result =
      body.method === "initialize"
        ? { protocolVersion: "2025-06-18" }
        : body.method === "tools/list"
          ? { tools: [{ name: "search", inputSchema: { type: "object" } }] }
          : { content: [{ type: "text", text: "模拟检索结果" }] };
    return res.end(JSON.stringify({ id: body.id, result }));
  }
  res.setHeader("Content-Type", "text/event-stream");
  const data = Buffer.from(
    'data: {"choices":[{"delta":{"content":"鲸落"}}]}\n\ndata: [DONE]\n\n',
  );
  res.write(data.subarray(0, data.indexOf("鲸") + 1));
  setTimeout(() => res.end(data.subarray(data.indexOf("鲸") + 1)), 30);
});
await new Promise((resolve, reject) =>
  mock.once("error", reject).listen(39212, "127.0.0.1", resolve),
);
const base = "http://127.0.0.1:39211",
  up = "http://127.0.0.1:39212",
  dir = mkdtempSync("./data-test-"),
  setup = randomUUID();
const app = spawn(
  process.execPath,
  [
    "node_modules/next/dist/bin/next",
    "start",
    "-H",
    "127.0.0.1",
    "-p",
    "39211",
  ],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      RELEASE: setup,
      SITE_ORIGIN: base,
      DATA_DIR: dir,
      SETUP_TOKEN: setup,
      LLM_ENDPOINTS: up + "/v1",
      MCP_ENDPOINTS: up + "/mcp",
      LOCAL_MCP_URL: up + "/mcp",
      LOCAL_MCP_TOKEN: setup,
    },
  },
);
let browser;
try {
  for (let i = 0; i < 60; i++) {
    if (await fetch(base + "/api/health").catch(() => null)) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.equal(
    (await (await fetch(base + "/api/health")).json()).release,
    setup,
  );
  let cookie = "";
  async function post(action, p, status = 200) {
    const res = await fetch(base + "/api/" + action, {
      method: "POST",
      headers: { origin: base, cookie, "x-nw": "1" },
      body: Buffer.isBuffer(p) ? p : JSON.stringify(p),
    });
    if (action === "login" && res.ok)
      cookie = res.headers.get("set-cookie").split(";")[0];
    const body = await res.text();
    assert.equal(res.status, status, action + body);
    return body;
  }
  const login = { username: "admin", password: "admin" };
  await post("login", login, 403);
  await post("login", { ...login, setup });
  await post("save", {}, 403);
  login.password = randomUUID();
  await post("password", { current: "admin", next: login.password });
  await post("save", {}, 401);
  await post("login", login);
  const draft = {
    id: 0,
    kind: "posts",
    title: "Hidden draft",
    body: "abc",
    url: "",
    category: "",
    tags: "",
    date: "2026-01-01",
    published: 0,
  };
  await post("save", draft);
  assert(!(await (await fetch(base + "/posts")).text()).includes(draft.title));
  const adminHTML = await (
    await fetch(base + "/admin", { headers: { cookie } })
  ).text();
  assert(adminHTML.includes(draft.title));
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(dir + "/blog.sqlite");
  draft.id = db
    .prepare("SELECT id FROM items WHERE title=?")
    .get(draft.title).id;
  assert.notEqual(
    db.prepare("SELECT password FROM account").get().password,
    login.password,
  );
  db.close();
  await post("save", { ...draft, published: 1, tags: "精选" });
  assert((await (await fetch(base + "/")).text()).includes("精选文章"));
  await post("save", draft);
  assert(
    !(await (await fetch(base + "/posts/" + draft.id)).text()).includes(
      draft.title,
    ),
  );
  await post("delete", { id: draft.id });
  await post("save", draft, 404);
  const image = JSON.parse(
    await post("upload", readFileSync("public/logo.svg")),
  );
  assert.equal(
    (await fetch(base + image.url)).headers.get("content-type"),
    "image/webp",
  );
  await post("test", { endpoint: up + "/no" }, 502);
  await post("test", { endpoint: up + "/v1" });
  assert.match(await post("list", { endpoint: up + "/mcp" }), /search/);
  assert.match(
    await post("call", { endpoint: up + "/mcp", name: "search" }),
    /模拟检索结果/,
  );
  if (process.env.API_ONLY) console.log("API tests passed");
  else {
    browser = await chromium.launch({
      args: ["--disable-gpu"],
      executablePath: process.env.CHROME || "/usr/bin/chromium",
    });
    const page = await browser.newPage();
    await page.route("https://images.unsplash.com/**", (route) =>
      route.abort(),
    );
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page
      .context()
      .addCookies([{ url: base, name: "nw", value: cookie.slice(3) }]);
    for (const width of [1300, 375]) {
      await page.setViewportSize({ width, height: 900 });
      for (const route of [
        "/",
        "/posts",
        "/posts/1",
        "/notes",
        "/photos",
        "/favorites",
        "/friends",
        "/tools",
        "/admin",
        "/tools/mcp",
        "/tools/ai-chat",
      ]) {
        const res = await page.goto(base + route, {
          waitUntil: "domcontentloaded",
        });
        assert.equal(res.status(), 200, route);
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          route + " overflow",
        );
        if (route === "/" && process.env.SCREEN)
          await page.screenshot({
            path: process.env.SCREEN + width + ".png",
            timeout: 12000,
          });
      }
    }
    await page.waitForTimeout(500);
    await page
      .locator("input")
      .first()
      .fill(up + "/v1");
    await page.getByPlaceholder("输入消息").fill("hello");
    await page
      .getByRole("button", { name: "发送", exact: true })
      .press("Enter");
    await page
      .getByText("鲸落", { exact: true })
      .waitFor({ state: "attached" });
    assert.deepEqual(errors, []);
    console.log("Smoke tests passed");
  }
} finally {
  await browser?.close();
  app.kill();
  mock.close();
  rmSync(dir, { recursive: true, force: true });
}
