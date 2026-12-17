export const sections = {
  posts: "文章",
  notes: "杂谈",
  photos: "照片",
  favorites: "收藏",
  tools: "工具",
  friends: "友链",
};
export type Kind = keyof typeof sections;
export type Item = {
  id: number;
  kind: Kind;
  title: string;
  category: string;
  tags: string;
  body: string;
  url: string;
  published: number;
  date: string;
};
export const defaults = {
  name: "NanoWhale 鲸落",
  logo: "/logo.svg",
  domain: "nanowhale.top",
  intro: "记录技术探索、海边散步与日常灵感。",
  accent: "#55e4dc",
  light: "#007579",
  friends:
    "欢迎交换独立博客链接。请附上站名、网址和一句介绍，链接失效后会定期清理。",
};
export type Site = typeof defaults;
