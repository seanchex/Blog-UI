"use client";
import { useState, useRef } from "react";
import { usePathname } from "next/navigation";
import {
  Sun,
  Moon,
  ArrowUpRight,
  MessagesSquare,
  Blocks,
  Terminal,
  Radio,
  BookOpen,
} from "lucide-react";
import { sections, Site, Kind, Item } from "../lib/config";
export function Header({ s }: { s: Site }) {
  const p = usePathname().split("/")[1];
  return (
    <header>
      <div>
        <a className="brand" href="/">
          <img src={s.logo} alt="" />
          {s.name}
        </a>
        <nav>
          {Object.entries({ "": "首页", ...sections }).map(([k, v]) => (
            <a key={k} className={p === k ? "active" : ""} href={"/" + k}>
              {v}
            </a>
          ))}
        </nav>
        <button
          aria-label="切换主题"
          className="theme"
          onClick={() => {
            const h = document.documentElement;
            localStorage.theme = h.dataset.theme =
              h.dataset.theme === "light" ? "dark" : "light";
          }}
        >
          <Sun />
          <Moon />
        </button>
      </div>
    </header>
  );
}
export function Shortcuts() {
  return (
    <div className="quick">
      <a href="/tools/ai-chat">
        <MessagesSquare />
        AI 对话
        <ArrowUpRight />
      </a>
      <a href="/tools/mcp">
        <Blocks />
        MCP 工具
        <ArrowUpRight />
      </a>
    </div>
  );
}
export function Feed({
  items,
  kind,
  home = false,
}: {
  items: Item[];
  kind: Kind;
  home?: boolean;
}) {
  const [filter, set] = useState(""),
    [pic, show] = useState<Item>(),
    dialog = useRef<HTMLDialogElement>(null);
  function keys(x: Item) {
    return [
      x.category,
      ...x.tags
        .split(/[,，]/)
        .map((t) => t.trim())
        .filter(Boolean)
        .map((t) => "#" + t),
    ].filter(Boolean);
  }
  const options = Array.from(new Set(items.flatMap(keys)));
  return (
    <>
      {!home && options.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-6">
          {["", ...options].map((v) => (
            <button
              className={filter === v ? "primary" : ""}
              key={v}
              onClick={() => set(v)}
            >
              {v || "全部"}
            </button>
          ))}
        </div>
      )}
      <div className={kind}>
        {!items.length && <p>暂时没有内容</p>}
        {items
          .filter((x) => !filter || keys(x).includes(filter))
          .map((x) => {
            if (kind === "photos")
              return (
                <button
                  key={x.id}
                  onClick={() => {
                    show(x);
                    dialog.current?.showModal();
                  }}
                >
                  <img src={x.url} alt={x.title} />
                  <span>{x.title}</span>
                </button>
              );
            if (kind === "notes")
              return (
                <div key={x.id}>
                  <small>
                    {x.date} · {x.title}
                  </small>
                  <p className="whitespace-pre-wrap">{x.body}</p>
                </div>
              );
            if (kind === "posts") {
              const Icon =
                x.category === "AI"
                  ? Radio
                  : x.category === "工程"
                    ? Terminal
                    : BookOpen;
              return (
                <a className="post" key={x.id} href={"/posts/" + x.id}>
                  <i>
                    <Icon />
                  </i>
                  <div>
                    <h3>{x.title}</h3>
                    <small>
                      {x.date}　·　{x.category}　{x.tags}
                    </small>
                  </div>
                  <ArrowUpRight />
                </a>
              );
            }
            return (
              <a className="card block" href={x.url || undefined} key={x.id}>
                <small>{x.category}</small>
                <h3>{x.title} ↗</h3>
                <p>{x.body}</p>
              </a>
            );
          })}
      </div>
      {kind === "photos" && (
        <dialog ref={dialog} onClick={() => dialog.current?.close()}>
          <img src={pic?.url} alt={pic?.title} />
          <button>关闭 ×</button> {pic?.title}
        </dialog>
      )}
    </>
  );
}
export async function request(
  action: string,
  data: unknown,
  signal?: AbortSignal,
) {
  let res: Response;
  try {
    res = await fetch("/api/" + action, {
      method: "POST",
      headers: {
        "X-NW": "1",
        "Content-Type": data instanceof File ? data.type : "application/json",
      },
      body: data instanceof File ? data : JSON.stringify(data),
      signal,
    });
  } catch {
    throw Error("请求中断，请检查网络和同源配置");
  }
  if (!res.ok)
    throw Error(
      (await res.json().catch(() => ({}))).error || "HTTP " + res.status,
    );
  return res;
}
