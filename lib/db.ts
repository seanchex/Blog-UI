import { DatabaseSync } from "node:sqlite";
import {
  randomBytes,
  scryptSync,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { mkdirSync } from "node:fs";
import { defaults, Item, Site } from "./config";
import { cookies } from "next/headers";
export const dir = process.env.DATA_DIR || "./data";
export function hash(password: string, salt = randomBytes(16).toString("hex")) {
  return (
    salt +
    "." +
    scryptSync(password, salt, 64, {
      N: 65536,
      r: 8,
      p: 2,
      maxmem: 128 * 1024 ** 2,
    }).toString("hex")
  );
}
export function verify(p: string) {
  const v = account().password;
  return timingSafeEqual(Buffer.from(v), Buffer.from(hash(p, v.split(".")[0])));
}
let connection: DatabaseSync;
export function db() {
  if (connection) return connection;
  mkdirSync(dir + "/uploads", { recursive: true, mode: 0o700 });
  const d = new DatabaseSync(dir + "/blog.sqlite");
  d.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS account(id INTEGER PRIMARY KEY,password TEXT,initial INTEGER,site TEXT);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,expires INTEGER);
CREATE TABLE IF NOT EXISTS items(id INTEGER PRIMARY KEY AUTOINCREMENT,kind TEXT,title TEXT,category TEXT,tags TEXT,body TEXT,url TEXT,published INTEGER,date TEXT);`);
  if (!d.prepare("select id from account").get()) {
    d.exec("BEGIN IMMEDIATE");
    try {
      if (
        d
          .prepare("insert or ignore into account values(1,?,1,?)")
          .run(hash("admin"), JSON.stringify(defaults)).changes
      ) {
        const seed = (
          kind: string,
          title: string,
          category: string,
          body = "",
          url = "",
          tags = "",
        ) =>
          d
            .prepare(
              "insert into items(kind,title,category,tags,body,url,published,date) values(?,?,?,?,?,?,1,date('now'))",
            )
            .run(kind, title, category, tags, body, url);
        seed(
          "posts",
          "把个人网站安放在一台小服务器上",
          "工程",
          "## 从端口开始\n\n一台主机上可以同时运行多个应用。先检查端口，再为新站分配回环地址。\n\n~~~bash\nss -ltnp\n~~~\n\n## 保留退路\n\n切换入口前，先在本机请求健康接口。旧进程可以等已有连接结束后再退出。",
          "",
          "Linux,部署",
        );
        seed(
          "posts",
          "流式对话里的第一枚 Token",
          "AI",
          "## 分块与边界\n\n网络分块可能把一个汉字分成两段。使用流式解码器保留不完整的字节，再按空行拆分 SSE 事件。\n\n~~~ts\nconst decoder = new TextDecoderStream()\nconst text = response.body?.pipeThrough(decoder)\n~~~",
          "",
          "SSE,TypeScript",
        );
        seed(
          "notes",
          "潮汐笔记",
          "日常",
          "把终端的光标调成了海盐青。窗外下起了雨，刚好适合写一点代码。",
        );
        seed("notes", "慢一点", "随笔", "散步时关掉通知，听完了一整段海浪。");
        [
          "1507525428034-b723cf961d3e",
          "1470770841072-f978cf4d019e",
          "1464822759023-fed622ff2c3b",
        ].forEach((s, i) =>
          seed(
            "photos",
            ["浅滩", "湖畔", "山脊"][i],
            "远方",
            "",
            "https://images.unsplash.com/photo-" + s + "?w=1200&q=82",
          ),
        );
        seed(
          "favorites",
          "The Linux Command Line",
          "书籍",
          "从命令行开始理解系统",
          "https://linuxcommand.org/tlcl.php",
        );
        seed(
          "favorites",
          "MDN Web Docs",
          "网站",
          "浏览器 API 参考",
          "https://developer.mozilla.org/zh-CN/",
        );
        seed(
          "friends",
          "Next.js",
          "示例",
          "框架官方博客 · 示例链接",
          "https://nextjs.org/blog",
        );
        seed(
          "tools",
          "JSON 格式化",
          "开发",
          "在线解析与校验",
          "https://jsonlint.com/",
        );
      }
      d.exec("COMMIT");
    } catch (e) {
      d.exec("ROLLBACK");
      d.close();
      throw e;
    }
  }
  connection = d;
  return d;
}
export function account() {
  return db().prepare("select * from account where id=1").get() as {
    password: string;
    initial: number;
    site: string;
  };
}
export function site(): Site {
  return { ...defaults, ...JSON.parse(account().site) };
}
export function list(all = false) {
  return db()
    .prepare(
      "select * from items " +
        (all ? "" : "where published=1 ") +
        "order by date desc,id desc",
    )
    .all()
    .map((row) => ({ ...row })) as Item[];
}
export const digest = (s: string) =>
  createHash("sha256").update(s).digest("hex");
export async function logged() {
  return !!db()
    .prepare("select token from sessions where token=? and expires>?")
    .get(digest((await cookies()).get("nw")?.value || ""), Date.now());
}
