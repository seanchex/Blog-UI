# Blog-UI · NanoWhale 鲸落

独立实现的 Next.js App Router、TypeScript、Tailwind CSS 与 Node 24 内置 SQLite 个人站。沿用原仓库 Apache-2.0 许可。Logo 与鲸鱼插画位于 public/。初始示例照片使用 Unsplash 外链，访客加载图片时会请求该域名，可在后台换成本地上传。

## 1　网络核查、接入拓扑和数据

请先读 [只读检查脚本](ops/inspect.sh) 和 [排查清单](ops/DEPLOY.md)。本机 PM2 部署请按 [当前上线与回滚手册](ops/native/README.md) 执行。现有边缘代理按精确域名转发到回环地址，两个版本共享宿主机持久化目录。只有宿主机 Nginx 分支适用自动切换脚本。容器反代、CDN 和其他代理的网络关系必须单独确认。

|目录或表|职责|
|---|---|
|app/[[...path]]/page.tsx|服务端路由、首页聚合、已发布文章、受保护入口|
|app/ui.tsx、style.css、layout.tsx|筛选、照片预览、导航、深浅模式、响应式布局|
|app/admin.tsx、app/chat.tsx|后台与工作台|
|app/api/[action]/route.ts|登录、会话、内容写入、上传、健康检查与转发入口|
|lib/config.ts、db.ts、relay.ts|站点初值与类型、参数化 SQL、模型和 MCP 协议|
|account|单管理员，id=1、独立随机盐的 scrypt 哈希、首次改密标志、站点 JSON|
|sessions|随机令牌的 SHA-256 摘要、8 小时过期时间，改密使全部会话失效|
|items|自增 id、kind、标题、分类、逗号分隔标签、正文、链接、发布状态、日期|
|data/uploads|随机 UUID 命名 WebP，存储于版本目录外。上传即有公开 URL，草稿附件不能存放机密。删除内容不自动删除文件，以免破坏其他引用|
|ops/、tests/|诊断、反代、发布与回滚、可选 MCP 服务、生产冒烟测试|

SQLite 使用 WAL，适合单机低写入量。不要把数据库挂在跨主机网络文件系统。站点初值仅在建库时写入，已上线的名称、Logo 地址、文案和两套强调色在后台修改。导航文字在 lib/config.ts，首屏背景在 public/ocean.svg。

## 2　运行和逐模块验收

使用 Node.js 24 和 npm 11，在新克隆目录执行。首次需生成初始化码，已有环境文件请保留。

```bash
npm ci
umask 077
test -e .env.local || sed "s/^SETUP_TOKEN=.*/SETUP_TOKEN=$(openssl rand -hex 32)/" .env.example > .env.local
npm run dev -- -H 127.0.0.1
```

打开 http://localhost:3000 ，使用后台时须与 SITE_ORIGIN 的协议、主机、端口完全一致。仅在自己的终端查看 .env.local 中的 SETUP_TOKEN。开发模式若需生产验收，先停止开发进程。

```bash
npm run check
npm run build
CHROME=/usr/bin/chromium npm test
node tests/mcp.mjs
npm start -- -H 127.0.0.1
```

浏览器测试需要本地 Chromium，可改 CHROME 指向 Chrome。测试另起临时库，在回环 39211–39213 运行，不操作生产库。部署不依赖 Chromium。

* 首页 / 展示最新文章、近期杂谈和照片等预览。/posts 按分类或标签过滤，/posts/数字 提供 GFM 和高亮代码。/notes、/photos、/favorites、/tools、/friends 分别提供时间线、相册、分类资源与链接。样例内容均可删除。
* /admin 首次使用 admin / admin 和初始化码。改为至少 12 位的唯一长密码，重新登录。导入 .md 或 .txt 会替换正文，文章上传图片会插入 Markdown，照片上传会填写链接。图片限制 8 MiB，保存文章 JSON 限制 2 MiB。可预览 Markdown，勾选「首页精选」会添加精选标签。勾选发布后保存，或在列表切换。站点配置支持站内图片路径及 HTTP(S) 链接。
* /tools/ai-chat 需已改密的管理员。LLM_ENDPOINTS 填服务端可达的完整基础 URL，例 http://127.0.0.1:8080/v1 。页面填相同地址、模型和可选 Bearer 密钥。测试请求 GET /models，发送使用 POST /chat/completions。SSE 限时 180 秒。参数与会话存于当前来源的 localStorage，刷新保留，退出登录不会清除。导出当前会话为 JSON 后可清空。密钥不持久化。切勿在 URL 中包含密钥。
* /tools/mcp 配置一个或多个 Streamable HTTP 服务，MCP_ENDPOINTS 填完整端点，多个 URL 用英文逗号分隔。使用 initialize、initialized、tools/list 和 tools/call，支持 JSON 或 SSE 回复、会话头、Bearer 和 30 秒超时。选中工具、检查参数模式、输入 JSON 并手动执行。服务或工具开关是当前浏览器的操作偏好，授权由上游控制。可将结果放入新对话，再自行输入问题。不会自动运行模型给出的指令。暂不支持 stdio、旧双端点 SSE 或 OAuth 登录。
* 生产使用 HTTPS 或可信隔离网络。接口地址必须与服务端白名单中规范化后的完整 URL 一致，禁止重定向、查询串和片段。容器内的 127.0.0.1 指向自身。私有模型建议走已有受控隧道或独立受限网络，禁止为此公开模型端口。连接失败先从应用所在网络检查 DNS、路由、证书和鉴权。浏览器只访问本站，跨源错误应核实反代和 SITE_ORIGIN，无需设置通配 CORS。

## 3　GitHub、首次上线与更新

优先查看 [PM2 部署与更新](ops/native/README.md)。另有 [Docker Compose 备选方案及 GitHub 工作流](ops/DEPLOY.md)。main 用于发布，feat/*、fix/* 开发，通过 PR 审阅，发行版可打 vX.Y.Z 标签。Git 忽略运行数据和密钥，Docker 使用构建上下文白名单。不要用 git add -f 加入本地数据。
