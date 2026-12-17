"use client";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import { useState } from "react";
import { Item, sections, Site, Kind } from "../lib/config";
import { request } from "./ui";
const blank: Item = {
  id: 0,
  kind: "posts",
  title: "",
  category: "",
  tags: "",
  body: "",
  date: new Date().toISOString().slice(0, 10),
  url: "",
  published: 0,
};
export default function Admin({
  auth,
  initial,
  items,
  site,
}: {
  auth: boolean;
  initial: boolean;
  items: Item[];
  site: Site;
}) {
  const [x, set] = useState(blank),
    [error, msg] = useState("");
  async function save(action: string, p: unknown) {
    try {
      await request(action, p);
      location.href = "/admin";
    } catch (e) {
      msg(String(e));
      window.scrollTo(0, 0);
    }
  }
  const form = (action: string) => (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    save(action, Object.fromEntries(new FormData(e.currentTarget)));
  };
  return (
    <section>
      <h1>{auth ? "站点管理" : "管理员登录"}</h1>
      <strong role="alert">{error}</strong>
      {!auth ? (
        <form method="post" className="card max-w-md" onSubmit={form("login")}>
          <label>
            用户名
            <input name="username" autoComplete="username" required />
          </label>
          <label>
            密码
            <input
              type="password"
              autoComplete="current-password"
              name="password"
              required
            />
          </label>
          {initial && (
            <label>
              首次初始化码
              <input type="password" name="setup" required />
            </label>
          )}
          <button className="primary">登录</button>
        </form>
      ) : (
        <>
          <button onClick={() => save("logout", {})}>退出登录</button>
          <details open={initial}>
            <summary>
              {initial ? "首次登录，请先修改默认密码" : "修改密码"}
            </summary>
            <form method="post" onSubmit={form("password")}>
              <input
                name="current"
                autoComplete="current-password"
                placeholder="原密码"
                type="password"
                required
              />
              <input
                name="next"
                autoComplete="new-password"
                placeholder="新密码，至少 12 位"
                type="password"
                minLength={12}
                required
              />
              <button>修改并重新登录</button>
            </form>
          </details>
          {!initial && (
            <>
              <details>
                <summary>站点配置</summary>
                <form method="post" onSubmit={form("site")}>
                  {Object.entries({
                    name: "站名",
                    domain: "域名",
                    intro: "介绍",
                    logo: "Logo 地址",
                    accent: "深色主题强调色",
                    light: "浅色主题强调色",
                    friends: "友链说明",
                  }).map(([k, v]) => (
                    <label key={k}>
                      {v}
                      <input name={k} defaultValue={site[k as keyof Site]} />
                    </label>
                  ))}
                  <button>保存配置</button>
                </form>
              </details>
              <div className="columns">
                <form
                  className="card"
                  method="post"
                  id="editor"
                  onSubmit={(e) => {
                    e.preventDefault();
                    save("save", x);
                  }}
                >
                  <h2>{x.id ? "编辑" : "新建"}内容</h2>
                  <select
                    value={x.kind}
                    onChange={(e) =>
                      set({ ...x, kind: e.target.value as Kind })
                    }
                  >
                    {Object.entries(sections).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                  {(["title", "date", "category", "tags", "url"] as const).map(
                    (k, i) => (
                      <label key={k}>
                        {
                          [
                            "标题",
                            "日期",
                            "分类 / 相册",
                            "标签（逗号分隔）",
                            "链接 / 图片地址",
                          ][i]
                        }
                        <input
                          required={i < 2}
                          type={i === 1 ? "date" : "text"}
                          value={x[k]}
                          onChange={(e) => set({ ...x, [k]: e.target.value })}
                        />
                      </label>
                    ),
                  )}
                  <label>
                    导入
                    Markdown（替换正文）或上传图片（文章末尾插图，其他类型填入地址）
                    <input
                      type="file"
                      accept=".md,.txt,image/jpeg,image/png,image/webp"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        try {
                          if (/\.(md|txt)$/i.test(f.name)) {
                            const body = await f.text();
                            set((y) => ({
                              ...y,
                              title: y.title || f.name,
                              body,
                            }));
                          } else {
                            const { url } = await (
                              await request("upload", f)
                            ).json();
                            set((y) =>
                              y.kind === "posts"
                                ? { ...y, body: y.body + "\n![](" + url + ")" }
                                : { ...y, url },
                            );
                          }
                        } catch (e) {
                          msg(String(e));
                          window.scrollTo(0, 0);
                        }
                      }}
                    />
                  </label>
                  {x.kind === "posts" && (
                    <label>
                      <input
                        type="checkbox"
                        checked={x.tags
                          .split(/[,，]/)
                          .some((t) => t.trim() === "精选")}
                        onChange={(e) => {
                          const tags = x.tags
                            .split(/[,，]/)
                            .map((t) => t.trim())
                            .filter((t) => t && t !== "精选");
                          if (e.target.checked) tags.push("精选");
                          set({ ...x, tags: tags.join(",") });
                        }}
                      />{" "}
                      首页精选
                    </label>
                  )}
                  <textarea
                    rows={10}
                    placeholder="正文 / 介绍"
                    value={x.body}
                    onChange={(e) => set({ ...x, body: e.target.value })}
                  />
                  {x.kind === "posts" && (
                    <details>
                      <summary>预览 Markdown</summary>
                      <article>
                        <Markdown remarkPlugins={[gfm]}>{x.body}</Markdown>
                      </article>
                    </details>
                  )}
                  <label>
                    <input
                      type="checkbox"
                      checked={!!x.published}
                      onChange={(e) =>
                        set({ ...x, published: +e.target.checked })
                      }
                    />{" "}
                    发布
                  </label>
                  <button className="primary">保存</button>
                  <button type="button" onClick={() => set(blank)}>
                    新建
                  </button>
                </form>
                <div>
                  {items.map((y) => (
                    <div className="card" key={y.id}>
                      <small>
                        {sections[y.kind]} · {y.published ? "已发布" : "草稿"}
                      </small>
                      <h3>{y.title}</h3>
                      <button
                        onClick={() => {
                          set(y);
                          location.hash = "editor";
                        }}
                      >
                        编辑
                      </button>{" "}
                      <button
                        onClick={() =>
                          save("save", { ...y, published: 1 - y.published })
                        }
                      >
                        {y.published ? "转草稿" : "发布"}
                      </button>{" "}
                      <button
                        onClick={() =>
                          confirm("确认删除 " + y.title + "？") &&
                          save("delete", y)
                        }
                      >
                        删除
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
