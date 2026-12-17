import "./style.css";
import { site } from "../lib/db";
import { Header } from "./ui";
import type { CSSProperties } from "react";
export const dynamic = "force-dynamic";
export function generateMetadata() {
  const s = site();
  return {
    title: s.name,
    description: s.intro,
    icons: { icon: s.logo || "/logo.svg" },
  };
}
export default function Layout({ children }: { children: React.ReactNode }) {
  const s = site();
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body style={{ "--dark": s.accent, "--light": s.light } as CSSProperties}>
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{document.documentElement.dataset.theme=localStorage.theme||'dark'}catch{}",
          }}
        />
        <Header s={s} />
        <main>{children}</main>
        <footer>
          © {new Date().getFullYear()} {s.name} · {s.domain}
          <a href="/admin">后台管理</a>
        </footer>
      </body>
    </html>
  );
}
