import {
  account,
  db,
  digest,
  dir,
  hash,
  logged,
  verify,
} from "../../../lib/db";
import { randomBytes, randomUUID } from "node:crypto";
import { writeFileSync, readFileSync } from "node:fs";
import { cookies } from "next/headers";
import { z } from "zod";
import { relay } from "../../../lib/relay";
import sharp from "sharp";
type C = { params: Promise<{ action: string }> };
const json = Response.json;
const fail = (error: string, status = 400) => json({ error }, { status });
export async function GET(req: Request, { params }: C) {
  const { action } = await params;
  if (action === "health")
    return json(
      { ok: !!account(), release: process.env.RELEASE || "local" },
      { headers: { "Cache-Control": "no-store" } },
    );
  if (/^[a-f0-9-]{36}\.webp$/.test(action)) {
    try {
      return new Response(
        new Uint8Array(readFileSync(dir + "/uploads/" + action)),
        {
          headers: {
            "Content-Type": "image/webp",
            "Cache-Control": "public,max-age=86400",
          },
        },
      );
    } catch {}
  }
  return fail("未找到", 404);
}
let attempts: number[] = [];
const short = z.string().trim().max(256);
const link = z
  .string()
  .max(2048)
  .refine(
    (x) =>
      !x ||
      (/^https?:\/\//.test(x) && URL.canParse(x)) ||
      (/^\/[\w./-]+$/.test(x) && !x.startsWith("//")),
  );
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export async function POST(req: Request, { params }: C) {
  const { action } = await params;
  const origin = process.env.SITE_ORIGIN || "http://localhost:3000";
  if (req.headers.get("origin") !== origin || req.headers.get("x-nw") !== "1")
    return fail("来源不匹配，请检查 SITE_ORIGIN 和反代", 403);
  const jar = await cookies();
  const secure = origin.startsWith("https:");
  try {
    const isLogin = action === "login";
    if (!isLogin && !(await logged())) return fail("请先登录后台", 401);
    const user = account();
    if (user.initial && !["login", "password", "logout"].includes(action))
      return fail("请先修改默认密码", 403);
    const size = Number(req.headers.get("content-length") || Infinity);
    if (size > (action === "upload" ? 8 * 1024 ** 2 : 2 * 1024 ** 2))
      return fail("请求过大或缺少长度", 413);
    if (action === "upload") {
      const file = randomUUID() + ".webp";
      const data = await sharp(Buffer.from(await req.arrayBuffer()), {
        limitInputPixels: 40000000,
      })
        .rotate()
        .resize({ width: 2400, withoutEnlargement: true })
        .webp()
        .toBuffer();
      writeFileSync(dir + "/uploads/" + file, data, { flag: "wx" });
      return json({ url: "/api/" + file });
    }
    const p = await req.json(),
      d = db();
    if (!isLogin && !(await logged())) return fail("登录已过期", 401);
    if (isLogin) {
      attempts = attempts.filter((t) => t > Date.now() - 60000);
      if (attempts.length >= 10) return fail("请稍后重试", 429);
      attempts.push(Date.now());
      if (
        account().initial &&
        (!process.env.SETUP_TOKEN || p.setup !== process.env.SETUP_TOKEN)
      )
        return fail("需要正确的首次初始化码", 403);
      if (p.username !== "admin" || !verify(short.parse(p.password)))
        return fail("登录失败", 401);
      const token = randomBytes(32).toString("hex");
      d.prepare("delete from sessions where expires<=?").run(Date.now());
      d.prepare("insert into sessions values(?,?)").run(
        digest(token),
        Date.now() + 28800000,
      );
      jar.set("nw", token, {
        httpOnly: true,
        sameSite: "strict",
        secure,
        path: "/",
        maxAge: 28800,
      });
    } else if (action === "logout") {
      d.prepare("delete from sessions where token=?").run(
        digest(jar.get("nw")!.value),
      );
      jar.delete("nw");
    } else if (action === "password") {
      const next = short.min(12).parse(p.next);
      if (!verify(short.parse(p.current))) return fail("原密码错误");
      const value = hash(next);
      d.exec("BEGIN IMMEDIATE");
      try {
        d.prepare("update account set password=?,initial=0 where id=1").run(
          value,
        );
        d.exec("delete from sessions; COMMIT");
      } catch (e) {
        d.exec("ROLLBACK");
        throw e;
      }
      jar.delete("nw");
    } else if (action === "site") {
      const s = z
        .object({
          name: short.min(1),
          domain: short,
          logo: link,
          intro: short,
          accent: color,
          light: color,
          friends: short,
        })
        .parse(p);
      d.prepare("update account set site=?").run(JSON.stringify(s));
    } else if (action === "save") {
      const x = z
        .object({
          id: z.number().int().nonnegative(),
          kind: z.enum([
            "posts",
            "notes",
            "favorites",
            "friends",
            "tools",
            "photos",
          ]),
          title: short.min(1),
          body: z.string().max(500000),
          tags: short,
          category: short,
          url: link,
          published: z.literal(1).or(z.literal(0)),
          date: z.iso.date(),
        })
        .parse(p);
      const vals = [
        x.kind,
        x.title,
        x.category,
        x.tags,
        x.body,
        x.url,
        x.published,
        x.date,
      ];
      if (x.id) {
        const saved = d
          .prepare(
            "update items set kind=?,title=?,category=?,tags=?,body=?,url=?,published=?,date=? where id=?",
          )
          .run(...vals, x.id);
        if (!saved.changes) return fail("内容已删除，请刷新页面", 404);
      } else
        d.prepare(
          "insert into items(kind,title,category,tags,body,url,published,date) values(?,?,?,?,?,?,?,?)",
        ).run(...vals);
    } else if (action === "delete")
      d.prepare("delete from items where id=?").run(
        z.number().int().positive().parse(p.id),
      );
    else if (["chat", "test", "list", "call"].includes(action)) {
      try {
        return await relay(action, p, req.signal);
      } catch (e) {
        return fail(
          e instanceof TypeError
            ? "连接失败，请检查 DNS、TLS、容器路由和重定向。服务端转发无需开放 CORS"
            : e instanceof DOMException
              ? "请求超时或中断"
              : (e as Error).message,
          502,
        );
      }
    } else return fail("未知操作", 404);
    return json({ ok: true });
  } catch {
    return fail("请检查字段、图片格式或数据目录权限");
  }
}
