# nanowhale.top 上线手册

本文第一至三节覆盖排查、拓扑和 GitHub。第四节起为 Docker 备选方案。现有宿主机 PM2 实例使用 [独立手册](native/README.md)，不要重复安装 Docker 或重建站点。

## 一　先确认目标机，逐项保留基线

本手册中的端口、目录和代理类型均为待核实的示例。不要在陌生主机上直接执行发布脚本。用云厂商控制台核实公网地址、SSH 端口和主机密钥。密码仅在自己终端的 SSH 提示中输入，不放入命令、环境变量、工单或聊天。

```bash
# 在云厂商控制台的 VPS 终端
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
# 在自己的电脑上，将 USER、VPS_IP 和端口替换为控制台确认的值。只接受与上一步一致的指纹
ssh -p 22 USER@VPS_IP
```

先在本地审阅 [inspect.sh](inspect.sh)。可从本地项目根目录用下列命令通过 SSH 只读执行，无需在 VPS 安装代码。结果可能包含 IP、内部域名和认证配置，只在受信终端查看。

```bash
ssh -p 22 USER@VPS_IP 'bash -s' < ops/inspect.sh
```

1. 对照 ss、netstat、lsof 的 TCP、UDP、IPv4、IPv6 和进程，核查 80、443、建议端口 3101/3102。用 systemctl status 进程号、/proc/进程号/exe 和工作目录定位 Node、Python、Go、FRP、隧道、定时任务和进程管理器。缺少的工具应标为未检查。若在用 PM2，切到原服务账户查看 pm2 list。检查 CPU、RAM、磁盘和 inode，确保可以同时容纳两版本、备份和镜像构建。资源不足应移到 CI 构建。
2. 以运行中的代理启动参数为准。核对 nginx -T、Caddyfile 或 Traefik 的静态配置、动态目录和 Docker labels，查精确域名、通配符、默认证书、自动重定向、HTTP/3 和 ACME 归属。容器代理须在对应容器内检查。确认无重复 Host 规则、无同名项目或路径，避免新站变成默认站。检查所有 Compose 项目、已停止容器、已发布端口、独立网络、FRP remotePort、WireGuard AllowedIPs 和策略路由。不要导出私钥或整份环境变量。
3. 主机核验 ufw、firewalld、iptables、nftables 和 Docker 转发链。云面板查看实例绑定的安全组、网络 ACL、负载均衡、NAT 和 CDN 源站规则，分别检查 IPv4/IPv6。只沿用已批准的访客入口，SSH 限管理来源。禁止对外放行应用、模型和 MCP 端口，不清空规则，不停止既有代理。Docker 建议 28 以上版本，另从可信外部网络确认回环端口未暴露。
4. 从外部网络和 VPS 核对 A、AAAA、CAA、CNAME、NS、TTL 和 CDN 代理状态。直连 A 应指向确认的公网 IP。AAAA 仅在 IPv6 确实可达时保留。CDN 模式应另核实回源地址及严格 TLS。如需改 DNS，记录旧值与 TTL，先验证源站。记录每个已授权站点的状态码、跳转、证书、关键路径内容和长连接，切换后原样复测。

```bash
docker ps -a
ip rule show
df -ih /
ss -ltnp '( sport = :3101 or sport = :3102 )'
for q in A AAAA CAA; do dig @1.1.1.1 nanowhale.top "$q" +noall +answer; done
# 为每个已有站点重复，按实际监听地址替换 127.0.0.1
host=nanowhale.top
curl -sSI --max-time 10 "https://$host/"
curl --resolve "$host:443:127.0.0.1" -sSI --max-time 10 "https://$host/"
openssl s_client -connect 127.0.0.1:443 -servername "$host" </dev/null 2>/dev/null | openssl x509 -noout -subject -dates -issuer
```

若域名已承载业务、监听冲突、没有可信回滚入口、存在未解释的配置变化或无法核验安全组，先查清再接入。确认无冲突后保存当前代理配置、证书恢复方式和云规则快照。不得把现有服务的 80/443 转交给新容器。

## 二　选择接入方式

```text
访客 → 原 80/443 代理和证书 → 仅 Host nanowhale.top
                              ├ 127.0.0.1:3101 → nanowhale-blog-0 web:3000
                              └ 127.0.0.1:3102 → nanowhale-blog-1 web:3000
两个版本仅在本机共享 /srv/blog-ui/data，入口每次只指向其中一个
每组 web → 该组内部 mcp:8090 或管理员明确允许的外部服务
```

下文脚本适用 **宿主机 Nginx、systemd、独立可用的两个端口和本机 TLS 终止**。若为宿主机 Caddy，在已有配置体系新增独立站点块 `nanowhale.top { reverse_proxy 127.0.0.1:3101 }`（花括号内指令独占一行），沿用其自动证书，caddy validate 后按原方式 reload。若为容器 Traefik/Caddy，容器的回环并非宿主机。使用专属代理网络，仅由代理访问 web:3000，精确 Host 路由、原有 entrypoint 和证书 resolver，移除宿主机端口发布，按原编排切换。上述分支不要执行宿主机 Nginx 切换脚本。若无代理，先确认 80/443 和默认站策略再单独安装并配置代理。

## 三　GitHub 工作流

仓库 https://github.com/seanchex/Blog-UI 已有 main。开发机使用自己的 GitHub 登录，VPS 拉取公开代码无需凭据。若以后转私有，使用只读部署密钥并核验 GitHub SSH 指纹。不要把访问令牌写进远程 URL。

```bash
git clone https://github.com/seanchex/Blog-UI.git
cd Blog-UI
git switch -c feat/home-copy
# 编辑后
npm ci && npm run check && npm run build && npm test && node tests/mcp.mjs
git add -p
git diff --cached --check
git diff --cached
git commit -m 'Update home copy'
git push -u origin feat/home-copy
gh pr create --base main --fill
```

新文件逐个 git add。审阅依赖锁、构建及运维文件后合并，建议保护 main。生产只发布可信提交。不要把未经审阅的分支交给有 Docker 权限的用户运行。

## 四　首次部署

以下为已完成核查的 Linux VPS 上的管理员操作。要求 Git、OpenSSL、curl、flock、sqlite3、Docker Engine 和 Compose v2（支持 up --wait），已有 Nginx 和证书管理流程。先确认系统软件版本，不对生产机做批量升级。脚本默认 rootful Docker 且未配置 UID 重映射，rootless 或 SELinux 环境按映射调整独立数据目录。首次路径必须全新，后续不可重新初始化。

```bash
set -e
umask 077
for path in /srv/blog-ui /etc/blog-ui; do test ! -e "$path"; done
mkdir /srv/blog-ui /etc/blog-ui
git clone --branch main --single-branch https://github.com/seanchex/Blog-UI.git /srv/blog-ui/src
cd /srv/blog-ui/src
git log -1 --oneline
docker compose version
install -d -m 0700 -o 1000 -g 1000 /srv/blog-ui/data
printf '3101\n3102\n' >/etc/blog-ui/ports
cat >/etc/blog-ui/runtime.env <<ENV
SITE_ORIGIN=https://nanowhale.top
SETUP_TOKEN=$(openssl rand -hex 32)
LLM_ENDPOINTS=
MCP_ENDPOINTS=
ENV
chmod 600 /etc/blog-ui/runtime.env
```

按需填写两个白名单。示例 LLM_ENDPOINTS=https://llm.example.org/v1 仅表示格式，必须换成自己的可信服务。使用内置 MCP 时，将 MCP_ENDPOINTS 设为 http://mcp:8090/mcp 并在 init 前执行以下可选步骤。不要把个人目录直接挂给工具。

```bash
install -d -m 0750 -o root -g 1000 /srv/blog-ui/documents
chmod 0644 ops/mcp.mjs
printf 'MCP_TOKEN=%s\nBRAVE_API_KEY=\n' "$(openssl rand -hex 32)" > /etc/blog-ui/mcp.env
chmod 600 /etc/blog-ui/mcp.env
# 在受信终端编辑 mcp.env 填入 Brave Search API 密钥。留空仅禁用搜索。
# 将允许读取的普通 .md 和 .txt 文件复制进 documents，属组 1000，权限 0640。
```

```bash
cd /srv/blog-ui/src
bash ops/release.sh init
curl -fsS http://127.0.0.1:3101/api/health
curl -fsS http://127.0.0.1:3101/ >/dev/null
```

Compose 构建会执行 npm ci、类型检查和 standalone 构建。首次健康检查创建数据库。若 init 中途失败，先看 docker compose -p nanowhale-blog-0 ps 和 docker logs nanowhale-blog-0-web-1。不要删除已生成的数据库。若已建库且 active.inc 缺失，修复容器后验证版本，再手动为本项目写入对应 proxy_pass 行，勿盲目重跑初始化。

### 证书与独立站点

先检查 nginx -T 确认实际 include 路径、监听参数、已有默认证书和站点。以下为已包含 /etc/nginx/conf.d/*.conf 的 IPv4 示例。按现网匹配 listen 参数，若有 AAAA 同步匹配 IPv6 监听。优先复用现有证书管理器并修改模板中的证书路径。若尚无证书，可在 DNS 已指向本机、80 可达且从未配置该域名时用以下 HTTP-01 流程。不可同时使用多个 ACME 客户端管理同一证书。

```bash
cd /srv/blog-ui/src
dest=/etc/nginx/conf.d/nanowhale.top.conf
test ! -e "$dest" && test ! -L "$dest" || exit 1
install -d -m 755 /var/www/nanowhale-acme
sed '/^}/q' ops/nanowhale.conf | sed 's@return 301 .*;@return 404;@' > "$dest"
nginx -t && systemctl reload nginx
certbot certonly --webroot -w /var/www/nanowhale-acme -d nanowhale.top
certbot certificates
```

确认实际路径和 SAN 后部署 TLS 配置。若复用现有证书，先设置 dest 并确保该位置没有原有配置。保留旧版本供恢复。

```bash
dest=/etc/nginx/conf.d/nanowhale.top.conf
install -m 600 ops/nanowhale.conf /etc/blog-ui/proposed.conf
# 如需调整，在此编辑 proposed.conf
install -m 600 /etc/blog-ui/proposed.conf "$dest.next"
mv -T "$dest.next" "$dest"
nginx -t && systemctl reload nginx
curl --resolve nanowhale.top:443:127.0.0.1 -fsS https://nanowhale.top/api/health
curl -fsS https://nanowhale.top/api/health
curl -sSI http://nanowhale.top/
```

若 nginx -t 失败不要 reload，立即把本次新增文件移出 include 目录，或恢复本次临时 HTTP 配置，再检查。若首次接入影响其他站点，只撤销本次新增虚拟主机并校验、reload，按原值恢复变更过的 DNS。复查所有基线、长连接、错误日志和证书链。使用 Certbot 时确认续期定时器、成功续期后 nginx -t 与 reload 的 deploy hook，按现有运维策略对本域执行 certbot renew --cert-name nanowhale.top --dry-run。

### 初始账号和工具

只在自己的 VPS 终端查看首次码，打开 https://nanowhale.top/admin ，输入 admin / admin 和该码，立即换成长随机密码并重新登录。未配置码时初始登录被拒绝。改密后清除 runtime.env 的 SETUP_TOKEN 值，下次容器替换生效，数据库已立即停用初始流程。后台设置站点和替换样例。MCP 页面填写上述内部地址和 mcp.env 内的 MCP_TOKEN，先列工具，再调用 list_documents 输入 {}，read_document 输入 {"filename":"guide.md"}，web_search 输入 {"query":"Next.js App Router"}。不要把密钥输入聊天正文。来自外部的结果应视为不可信数据。

## 五　更新、验证与回滚

```bash
cd /srv/blog-ui/src
git fetch origin main
git log --oneline HEAD..origin/main
git diff HEAD origin/main -- Dockerfile compose.yaml compose.mcp.yaml ops package.json package-lock.json
# 确认目标提交与已审阅版本一致后
bash ops/release.sh update
curl -fsS https://nanowhale.top/api/health
git rev-parse HEAD
docker ps --filter name=nanowhale-blog
```

脚本上锁，先检查旧入口、在线备份 SQLite 并复制上传目录，再 git pull --ff-only、构建非活动版本、等待健康、核对提交号、原子替换 include、nginx -t、平滑 reload 和本地 HTTPS 验证。若发布脚本自身更新会要求复核再运行。切换阶段失败会尝试恢复旧 include。保留前一个容器用于回切；两个版本共享可写数据，仅允许向后兼容的数据变更。再次更新前应等长连接排空，检查备份容量。发布后从站外检查 HTTPS、后台、图片、模型流式响应和原有站点。缓存/CDN 排除后台、API 和个性化页面。

```bash
# 仅在已有两个成功版本、旧容器仍健康且数据库兼容时切回
cd /srv/blog-ui/src
bash ops/release.sh rollback
curl -fsS https://nanowhale.top/api/health
```

回切不会重置 Git 和数据库。后续从 GitHub 提交修复或 revert，再 update。若两个版本都不可用，用已验证镜像和 /srv/blog-ui/backups 下的副本在隔离目录演练恢复。数据库破坏时先冻结本站写入、保存当前库及 WAL、核对备份完整性和 uid 1000 权限，再在独立目录恢复并核验后切换。恢复历史数据可能丢失备份后的更新，不要直接覆盖现库。定期做加密异机备份和恢复演练，单独保管 runtime.env、mcp.env、Nginx 配置和证书。浏览器会话需自行导出。
