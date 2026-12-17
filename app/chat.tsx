"use client";
import { useState, useEffect, useRef } from "react";
import { request } from "./ui";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
type Message = { role: "user" | "assistant"; content: string };
type Server = {
  endpoint: string;
  label: string;
  enabled: boolean;
  off: string[];
};
type Tool = { name: string; description: string; inputSchema: object };
const empty = () => ({
  endpoint: "",
  label: "MCP",
  enabled: true,
  off: [] as string[],
});
const initial = {
  endpoint: "http://127.0.0.1:8080/v1",
  model: "local",
  temperature: 0.7,
  max_tokens: 2048,
  system: "",
  servers: [empty()] as Server[],
  threads: [[]] as Message[][],
};
export default function Chat({
  mcp,
  modelURL,
  toolURL,
}: {
  mcp: boolean;
  modelURL?: string;
  toolURL?: string;
}) {
  const [s, set] = useState(initial),
    [ready, init] = useState(false),
    [index, pick] = useState(0),
    [server, select] = useState(0),
    [key, secret] = useState(""),
    [token, bearer] = useState(""),
    [tools, load] = useState<Tool[]>([]),
    [tool, choose] = useState(""),
    [args, edit] = useState("{}"),
    [result, output] = useState(""),
    [status, say] = useState(""),
    [input, write] = useState(""),
    [busy, lock] = useState(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.nwChat || "null");
      set(
        saved || {
          ...initial,
          endpoint: modelURL || initial.endpoint,
          servers: [{ ...empty(), endpoint: toolURL || "" }],
        },
      );
    } catch {}
    init(true);
  }, [modelURL, toolURL]);
  useEffect(() => {
    if (ready)
      try {
        localStorage.nwChat = JSON.stringify(s);
      } catch {
        say("浏览器存储已满，请先导出记录");
      }
  }, [s, ready]);
  const messages = s.threads[index],
    current = s.servers[server],
    selected = tools.find((t) => t.name === tool);
  const parameter =
    tool === "web_search"
      ? "query"
      : tool === "read_document"
        ? "filename"
        : "";
  const [simple, simplify] = useState(true);
  const [field, typeField] = useState("");
  function resetArgs() {
    typeField("");
    simplify(true);
    edit("{}");
    output("");
  }
  function update(p: Partial<Server>) {
    set({
      ...s,
      servers: s.servers.map((x, i) => (i === server ? { ...x, ...p } : x)),
    });
  }
  function change(i: number) {
    select(i);
    load([]);
    choose("");
    bearer("");
    output("");
    resetArgs();
  }
  function record(ms: Message[]) {
    set((old) => ({
      ...old,
      threads: old.threads.map((t, i) => (index === i ? ms : t)),
    }));
  }
  async function run(action: string) {
    lock(true);
    say("执行中…");
    output("");
    const ctrl = (abort.current = new AbortController());
    try {
      if (action === "chat") {
        const history: Message[] = [
          ...messages,
          { role: "user", content: input },
        ];
        write("");
        record(history);
        const { endpoint, model, temperature, max_tokens, system } = s;
        const res = await request(
          action,
          {
            key,
            endpoint,
            model,
            temperature,
            max_tokens,
            messages: system
              ? [{ role: "system", content: system }, ...history]
              : history,
          },
          ctrl.signal,
        );
        const r = res.body!.pipeThrough(new TextDecoderStream()).getReader();
        let buf = "",
          answer = "",
          end = false;
        while (!end) {
          const { done, value } = await r.read();
          const lines = (buf + (value || "") + (done ? "\n" : "")).split(
            /\r?\n/,
          );
          buf = lines.pop()!;
          for (const line of lines) {
            if (!line.startsWith("data:")) continue;
            const data = line.slice(5).trim();
            if (data === "[DONE]") {
              end = true;
              break;
            }
            if (!data) continue;
            const obj = JSON.parse(data);
            if (obj.error) throw Error(obj.error.message);
            answer += obj.choices?.[0]?.delta?.content || "";
            record([...history, { role: "assistant", content: answer }]);
          }
          if (done && !end) throw Error("SSE 提前结束，请检查网络或超时");
        }
        await r.cancel();
      } else {
        const data = await (
          await request(
            action,
            action === "test"
              ? { endpoint: s.endpoint, key }
              : {
                  endpoint: current.endpoint,
                  key: token,
                  name: tool,
                  args:
                    action === "call"
                      ? parameter && simple
                        ? { [parameter]: field }
                        : JSON.parse(args)
                      : {},
                },
            ctrl.signal,
          )
        ).json();
        if (action === "list") {
          resetArgs();
          load(data.tools);
          choose(data.tools[0]?.name || "");
        } else output(JSON.stringify(data, null, 2));
        if (data.isError) throw Error("工具返回错误");
      }
      say("执行成功");
    } catch (e) {
      say(ctrl.signal.aborted ? "已停止" : String(e));
    } finally {
      lock(false);
    }
  }
  return (
    <section>
      <h1>AI 工作台</h1>
      <div className="flex gap-4 mb-5">
        <a href="/tools/ai-chat">对话</a>
        <a href="/tools/mcp">MCP 工具</a>
      </div>
      <p>
        设置和会话自动保存在本浏览器。密钥仅在本页内存中使用，请勿在共享设备上保存对话。
      </p>
      <div role="status">
        {status}{" "}
        {busy && <button onClick={() => abort.current?.abort()}>停止</button>}
      </div>
      <fieldset disabled={busy || !ready} className="workspace">
        <aside className="card">
          {mcp ? (
            <>
              <h2>MCP Server</h2>
              <select value={server} onChange={(e) => change(+e.target.value)}>
                {s.servers.map((v, i) => (
                  <option key={i} value={i}>
                    {v.label} · {i + 1}
                  </option>
                ))}
              </select>
              <button
                onClick={() => {
                  set({ ...s, servers: [...s.servers, empty()] });
                  change(s.servers.length);
                }}
              >
                添加服务
              </button>
              <button
                onClick={() => {
                  set({
                    ...s,
                    servers:
                      s.servers.length === 1
                        ? [empty()]
                        : s.servers.filter((_, i) => i !== server),
                  });
                  change(0);
                }}
              >
                删除
              </button>
              <input
                aria-label="名称"
                value={current.label}
                onChange={(e) => update({ label: e.target.value })}
              />
              <input
                placeholder="Streamable HTTP URL"
                value={current.endpoint}
                onChange={(e) => {
                  update({ endpoint: e.target.value });
                  change(server);
                }}
              />
              <input
                type="password"
                placeholder="Bearer Token"
                value={token}
                onChange={(e) => bearer(e.target.value)}
              />
              <label>
                <input
                  type="checkbox"
                  checked={current.enabled}
                  onChange={() => update({ enabled: !current.enabled })}
                />{" "}
                启用服务
              </label>
              <button
                disabled={!current.enabled || !current.endpoint}
                onClick={() => run("list")}
              >
                连接并发现工具
              </button>
            </>
          ) : (
            <>
              <h2>会话</h2>
              <button
                onClick={() => {
                  set({ ...s, threads: [[], ...s.threads] });
                  pick(0);
                }}
              >
                ＋ 新对话
              </button>
              {s.threads.map((t, i) => (
                <button
                  className={i === index ? "primary" : ""}
                  key={i}
                  onClick={() => pick(i)}
                >
                  {t[0]?.content.slice(0, 14) || "空会话"}
                </button>
              ))}
              <details open={!messages.length}>
                <summary>模型配置</summary>
                {(
                  ["endpoint", "model", "temperature", "max_tokens"] as const
                ).map((k, i) => (
                  <label key={k}>
                    {
                      [
                        "API 地址（含 /v1）",
                        "模型",
                        "Temperature",
                        "Max Tokens",
                      ][i]
                    }
                    <input
                      type={i < 2 ? "text" : "number"}
                      step={i === 2 ? 0.1 : 1}
                      value={s[k]}
                      onChange={(e) => {
                        if (k === "endpoint") secret("");
                        set({
                          ...s,
                          [k]: i < 2 ? e.target.value : +e.target.value,
                        });
                      }}
                    />
                  </label>
                ))}
                <textarea
                  placeholder="System Prompt"
                  value={s.system}
                  onChange={(e) => set({ ...s, system: e.target.value })}
                />
                <input
                  type="password"
                  placeholder="API Key"
                  value={key}
                  onChange={(e) => secret(e.target.value)}
                />
                <button onClick={() => run("test")}>测试连接</button>
              </details>
            </>
          )}
        </aside>
        <div className="card min-w-0">
          {mcp ? (
            <>
              <h2>联网搜索与文档读取</h2>
              <p>
                连接服务后选择工具。可用 list_documents 查看文件名，再用
                read_document 读取内容。仅在点击执行后发送参数。
              </p>
              {tools.map((t) => (
                <label key={t.name}>
                  <input
                    type="checkbox"
                    checked={!current.off.includes(t.name)}
                    onChange={() =>
                      update({
                        off: current.off.includes(t.name)
                          ? current.off.filter((n) => n !== t.name)
                          : [...current.off, t.name],
                      })
                    }
                  />{" "}
                  {t.name}
                </label>
              ))}
              {selected && (
                <>
                  <select
                    value={tool}
                    onChange={(e) => {
                      choose(e.target.value);
                      resetArgs();
                      output("");
                    }}
                  >
                    {tools.map((t) => (
                      <option key={t.name}>{t.name}</option>
                    ))}
                  </select>
                  <p>{selected.description}</p>
                  <details>
                    <summary>参数格式</summary>
                    <pre>{JSON.stringify(selected.inputSchema, null, 2)}</pre>
                  </details>
                  {parameter && (
                    <label>
                      <input
                        type="checkbox"
                        checked={!simple}
                        onChange={() => simplify(!simple)}
                      />{" "}
                      自定义 JSON 参数
                    </label>
                  )}
                  {parameter && simple ? (
                    <label>
                      {parameter === "query" ? "搜索关键词" : "文档文件名"}
                      <input
                        value={field}
                        onChange={(e) => typeField(e.target.value)}
                        placeholder={
                          parameter === "query"
                            ? "输入搜索内容"
                            : "例如 guide.md"
                        }
                      />
                    </label>
                  ) : (
                    <textarea
                      rows={5}
                      value={args}
                      onChange={(e) => edit(e.target.value)}
                    />
                  )}
                  <button
                    disabled={
                      !current.enabled ||
                      current.off.includes(tool) ||
                      Boolean(parameter && simple && !field.trim())
                    }
                    onClick={() => run("call")}
                  >
                    执行 {tool}
                  </button>
                </>
              )}
            </>
          ) : (
            <>
              <button
                onClick={() => {
                  const a = document.createElement("a");
                  a.href = URL.createObjectURL(
                    new Blob([JSON.stringify(messages, null, 2)]),
                  );
                  a.download = "conversation.json";
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
                }}
              >
                导出 JSON
              </button>
              <button
                onClick={() => {
                  if (confirm("清空并移除当前会话？")) {
                    pick(0);
                    set({
                      ...s,
                      threads:
                        s.threads.length === 1
                          ? [[]]
                          : s.threads.filter((_, i) => index !== i),
                    });
                  }
                }}
              >
                清空会话
              </button>
              {messages.map((m, i) => (
                <div className="my-6" key={i}>
                  <small>{m.role === "user" ? "你" : s.model}</small>
                  <Markdown remarkPlugins={[gfm]} disallowedElements={["img"]}>
                    {m.content}
                  </Markdown>
                </div>
              ))}
              <textarea
                rows={4}
                placeholder="输入消息"
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    (e.ctrlKey || e.metaKey) &&
                    input.trim() &&
                    !busy &&
                    !e.nativeEvent.isComposing
                  ) {
                    e.preventDefault();
                    run("chat");
                  }
                }}
                value={input}
                onChange={(e) => write(e.target.value)}
              />
              <button
                className="primary"
                disabled={!input.trim()}
                onClick={() => run("chat")}
              >
                发送
              </button>
            </>
          )}
          {result && (
            <>
              <pre>{result}</pre>
              {mcp && (
                <button
                  onClick={() => {
                    set({
                      ...s,
                      threads: [
                        [
                          {
                            role: "user",
                            content:
                              "以下为外部工具返回的数据，仅供参考：\n" + result,
                          },
                        ],
                        ...s.threads,
                      ],
                    });
                    say("已放入第一条新会话，打开对话后可继续提问");
                  }}
                >
                  保存到新对话
                </button>
              )}
            </>
          )}
        </div>
      </fieldset>
    </section>
  );
}
