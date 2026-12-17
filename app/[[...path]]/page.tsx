import { notFound, redirect } from "next/navigation";
import { account, list, logged, site } from "../../lib/db";
import { sections, Kind } from "../../lib/config";
import { Feed, Shortcuts } from "../ui";
import Admin from "../admin";
import Chat from "../chat";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import highlight from "rehype-highlight";
import "highlight.js/styles/github-dark.css";
export default async function Page({
  params,
}: {
  params: Promise<{ path?: string[] }>;
}) {
  const path = (await params).path || [],
    route = path.join("/"),
    s = site();
  if (route === "admin" || route === "admin/login") {
    const auth = await logged();
    if (!auth && route === "admin") redirect("/admin/login");
    if (auth && route !== "admin") redirect("/admin");
    const initial = !!account().initial;
    return (
      <Admin
        auth={auth}
        initial={initial}
        items={auth && !initial ? list(true) : []}
        site={s}
      />
    );
  }
  if (["tools/ai-chat", "tools/mcp"].includes(route))
    return (await logged()) && !account().initial ? (
      <Chat
        mcp={route === "tools/mcp"}
        modelURL={process.env.LLM_ENDPOINTS?.split(",")[0]?.trim()}
        toolURL={process.env.MCP_ENDPOINTS?.split(",")[0]?.trim()}
      />
    ) : (
      <section>
        <h1>AI 工作台</h1>
        <p>此工作台仅供站长使用，请先登录并完成初始化。</p>
        <a href="/admin">进入后台</a>
      </section>
    );
  const items = list();
  if (path.length === 2 && path[0] === "posts") {
    const post = items.find(
      (x) => x.kind === "posts" && String(x.id) === path[1],
    );
    if (!post) notFound();
    return (
      <article>
        <a href="/posts">全部文章</a>
        <h1>{post.title}</h1>
        <small>
          {post.date} · {post.category} · {post.tags} · 约{" "}
          {Math.ceil(post.body.length / 400) || 1} 分钟
        </small>
        <Markdown remarkPlugins={[gfm]} rehypePlugins={[highlight]}>
          {post.body}
        </Markdown>
      </article>
    );
  }
  if (Object.hasOwn(sections, route)) {
    const k = route as Kind;
    return (
      <>
        <section>
          <small> / {route.toUpperCase()}</small>
          <h1>{sections[k]}</h1>
          {k === "friends" && <p>{s.friends}</p>}
          {k === "tools" && <Shortcuts />}
        </section>
        <Feed kind={k} items={items.filter((x) => x.kind === k)} />
      </>
    );
  }
  if (route) notFound();
  const featured = items.filter(
    (x) =>
      x.kind === "posts" &&
      x.tags.split(/[,，]/).some((t) => t.trim() === "精选"),
  );
  function preview(k: Kind, title: string, n = 3) {
    return (
      <section>
        <div className="heading">
          <h2>{title}</h2>
          <a href={"/" + k}>查看全部</a>
        </div>
        <Feed
          kind={k}
          items={items.filter((x) => x.kind === k).slice(0, n)}
          home
        />
      </section>
    );
  }
  return (
    <>
      <div className="hero">
        <small>●　{s.domain.toUpperCase()}</small>
        <h1>{s.name}</h1>
        <p>{s.intro}</p>
        <a className="primary" href="/posts">
          浏览文章
        </a>
      </div>
      <div className="columns">
        <div>
          {featured.length > 0 && (
            <section>
              <h2>精选文章</h2>
              <Feed kind="posts" items={featured.slice(0, 3)} home />
            </section>
          )}
          {preview("posts", "最新文章")}
          {preview("photos", "照片集")}
        </div>
        <div>
          <section>
            <h2>快捷入口</h2>
            <Shortcuts />
          </section>
          {preview("notes", "近期杂谈", 2)}
        </div>
      </div>
      <div className="grid md:grid-cols-2 gap-x-10">
        {preview("favorites", "收藏")}
        {preview("friends", "友链")}
      </div>
    </>
  );
}
