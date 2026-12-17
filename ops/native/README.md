# 单机 PM2 与 Nginx 上线手册

适用于已由宿主机 Nginx 处理根域名 HTTPS、www 独立且首页静态的 Linux 主机。所有命令默认以服务器管理员执行。已部署实例请直接看「日常更新」。Docker 方案与本方案二选一，不能在同一目录混用。

## 1　只读排查

先完成 [基线与安全组清单](../DEPLOY.md) 第一节，检查 [诊断命令](../inspect.sh)。重点确认 Nginx 的 stream SNI 分流与 HTTP TLS 终止层。只在已经匹配根域名的 HTTP server 内接入，保留流量分配、证书、ACME、www、模型服务和未知 SNI 的处理方式。若已跳转到 www，要先备份跳转规则和配置原件。这套脚本要求本机可以通过 127.0.0.1:443 和 SNI 访问两个站点，且 www 首页内容哈希稳定。

```bash
nginx -t
ss -tulpn
ss -ltnp '( sport = :3101 or sport = :3102 or sport = :3189 )'
for h in nanowhale.top www.nanowhale.top; do
  curl --noproxy '*' --resolve "$h:443:127.0.0.1" -sSI "https://$h/"
  openssl s_client -connect 127.0.0.1:443 -servername "$h" </dev/null 2>/dev/null | openssl x509 -noout -dates -ext subjectAltName
done
curl --noproxy '*' --resolve www.nanowhale.top:443:127.0.0.1 -fsS https://www.nanowhale.top/ | sha256sum
```

## 2　首次安装

适用于 Debian x86_64、systemd、Python 3 sqlite3、OpenSSL、curl、tar、flock、Git 和受信的现有 TLS 配置。先检查软件缺口，缺 Git 时先模拟 apt-get -s install --no-install-recommends git，确认不会升级或删除现有软件。端口与用户名冲突就停下重选。以下 Node 版本及哈希对应本次部署，日后升级须重新核实官方校验值与兼容性。

```bash
set -euo pipefail
umask 022
for u in blogui blogbuild blogmcp; do if id "$u" 2>/dev/null; then exit 1; fi; done
for d in /srv/blog-ui /opt/blog-ui /etc/blog-ui /etc/systemd/system/blog-ui@.service /etc/systemd/system/blog-mcp.service; do test ! -e "$d" && test ! -L "$d" || exit 1; done
mkdir /opt/blog-ui /srv/blog-ui /srv/blog-ui/slots
install -d -m 700 /etc/blog-ui /srv/blog-ui/backups
for u in blogui blogbuild blogmcp; do
  useradd --system -M --home-dir /srv/blog-ui/$u --shell /usr/sbin/nologin --user-group "$u"
  install -d -m 700 -o "$u" -g "$u" /srv/blog-ui/$u
done
install -d -m 700 -o blogui -g blogui /srv/blog-ui/data /srv/blog-ui/data/uploads
install -d -m 750 -o root -g blogmcp /srv/blog-ui/documents
cd /opt/blog-ui
curl -fsSL https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-x64.tar.gz -o node.tgz
echo 'dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937  node.tgz' | sha256sum -c -
mkdir node
tar xzf node.tgz --strip-components=1 -C node
export PATH=/opt/blog-ui/node/bin:$PATH
runuser -u blogbuild -- npm install --ignore-scripts --prefix /srv/blog-ui/blogbuild/supervisor --no-fund --no-audit pm2@7.1.4
cp -a /srv/blog-ui/blogbuild/supervisor /opt/blog-ui/pm2
chown -R root:root /opt/blog-ui/pm2
runuser -u blogbuild -- git clone --single-branch --branch main https://github.com/seanchex/Blog-UI.git /srv/blog-ui/blogbuild/src
cd /srv/blog-ui/blogbuild/src
runuser -u blogbuild -- git log -1 --oneline
```

审阅当前提交与服务定义，确认后安装。构建账号负责 Git 和构建，站点账号只能写数据与 PM2 状态目录，MCP 账号只读授权文档。PM2 实例由 systemd 管理，每个端口单独启动，不需要额外运行 pm2 startup 或 pm2 save。

```bash
set -euo pipefail
cd /srv/blog-ui/blogbuild/src
umask 077
install -m 0644 ops/native/*.service /etc/systemd/system/
install -m 0700 ops/native/release.sh /opt/blog-ui/release.sh
install -m 0644 ops/mcp.mjs /opt/blog-ui/mcp.mjs
install -m 0644 ops/native/root-location.inc /etc/blog-ui/root-location.inc
printf '3101\n3102\n' > /etc/blog-ui/ports
token=$(openssl rand -hex 32)
printf 'MCP_TOKEN=%s\nBRAVE_API_KEY=\n' "$token" > /etc/blog-ui/mcp.env
cat >/etc/blog-ui/runtime.env <<ENV
SITE_ORIGIN=https://nanowhale.top
SETUP_TOKEN=$(openssl rand -hex 32)
LLM_ENDPOINTS=
MCP_ENDPOINTS=http://127.0.0.1:3189/mcp
LOCAL_MCP_URL=http://127.0.0.1:3189/mcp
LOCAL_MCP_TOKEN=$token
ENV
unset token
# 在本机受信编辑器中补充可信模型基础地址，含 /v1，多个地址用英文逗号分隔。
systemctl daemon-reload
systemctl enable --now blog-mcp.service
sha=$(runuser -u blogbuild -- git rev-parse HEAD)
/opt/blog-ui/release.sh init "$sha"
curl -fsS http://127.0.0.1:3101/api/health
curl -fsS http://127.0.0.1:3101/ >/dev/null
```

若初始化中断，检查 journalctl -u blog-ui@3101 和 slots。已有库禁止重新建库。修复后验证候选版本与端口，只在确认 active.inc 未创建时按脚本 line 函数格式补写该行。

## 3　只切换根域名

先在 include 目录外备份实际的 HTTP、HTTPS 原文件，保留权限、所有者与软链接。仅当根域名已有独立的 HTTPS server 时，将其中跳到 www 的 return 行替换为下行。该片段不占用任何监听端口。若根域与 www 共用一个 server，先拆出精确根域名，不能在共用块直接替换。

```nginx
include /etc/blog-ui/root-location.inc;
```

HTTP 块保留 ACME challenge 路径，移除根域名跳往 www 的额外分支，沿用已限定站点的 HTTPS 升级。先比较 diff，再原子替换对应原件。不要新增第二份同名 TLS 虚拟主机。nginx -t 失败直接恢复文件。验证失败也应恢复本次修改，复检再 reload。

```bash
nginx -t && systemctl reload nginx
curl --noproxy '*' --resolve nanowhale.top:443:127.0.0.1 -fsS https://nanowhale.top/api/health
curl -fsS https://nanowhale.top/api/health
curl -fsS https://www.nanowhale.top/ | sha256sum
ss -ltnp '( sport = :3101 or sport = :3102 or sport = :3189 )'
```

从站外复测原站路径、模型鉴权、证书链、DNS 和长连接。浏览器可能缓存旧 301，使用全新隐私窗口检查。

## 4　初始化与工具

在自己的 SSH 终端执行下列命令，勿将输出保存到仓库或聊天。

```bash
sed -n 's/^SETUP_TOKEN=//p' /etc/blog-ui/runtime.env
```

打开 https://nanowhale.top/admin ，输入 admin、admin 和初始化码。立即设为至少 12 位的独立密码，再登录。改密后会话全部注销，初始登录入口被数据库禁用。确认新密码可用后执行下行，后续更新将移除进程内的旧码。

```bash
sed -i 's/^SETUP_TOKEN=.*/SETUP_TOKEN=/' /etc/blog-ui/runtime.env
```

在后台更换示例内容、站名、Logo 和强调色。文章勾选首页精选后发布即可加入精选。/tools/ai-chat 中填模型名与 API Key 并测试。浏览器只保存非密钥参数和对话，退出不会清空本机记录。自带 MCP 由服务端自动附加令牌，在 /tools/mcp 连接本机默认服务即可。可授权的 md、txt 文件放入 /srv/blog-ui/documents，root:blogmcp、0640，上限 128 KiB。先调用 list_documents，再 read_document。联网搜索需在 /etc/blog-ui/mcp.env 填 BRAVE_API_KEY 后执行 systemctl restart blog-mcp。搜索词会发给 Brave。新增外部 MCP 服务要先在 runtime.env 的 MCP_ENDPOINTS 添加完整 URL，再按下节更新。只对 LOCAL_MCP_URL 精确匹配的端点自动使用内部密钥。

## 5　日常更新

开发端按 [GitHub 工作流](../DEPLOY.md) 建分支、测试、推送与合并。VPS 先检查资源、差异和版本。

```bash
cd /srv/blog-ui/blogbuild/src
runuser -u blogbuild -- git fetch origin main
runuser -u blogbuild -- git log --oneline HEAD..origin/main
runuser -u blogbuild -- git diff HEAD origin/main
sha=$(runuser -u blogbuild -- git rev-parse origin/main)
echo "$sha"
```

确认提交已审阅且 SQLite 结构向后兼容，再执行。脚本限制构建为 75% CPU 和 1050 MiB，内存不足请改为异机构建。版本切换前等待上一轮长连接排空。

```bash
/opt/blog-ui/release.sh update "$sha"
curl -fsS https://nanowhale.top/api/health
systemctl is-active blog-mcp nginx
curl -fsS https://www.nanowhale.top/ | sha256sum
```

脚本先验证旧入口、在线备份 SQLite 与附件，再 git pull --ff-only，核对 SHA，执行 npm ci、类型检查和构建，在另一回环端口启动并验证版本后切换 include。若 release.sh 变化会停止，审核无误后重新 install 该脚本再执行。服务定义、MCP 源文件和根域名片段独立安装，变更这些文件时需另做备份和审阅，仅重载受影响的服务。保留上一版本，定期检查备份空间及做异机加密备份。

```bash
# 仅在已有两个成功版本且数据兼容时运行
/opt/blog-ui/release.sh rollback
curl -fsS https://nanowhale.top/api/health
```

首次接入如需恢复跳转，应恢复单独备份的原始 Nginx 配置，先核对后续是否有其他人修改，禁止覆盖他人的新变更。版本回切不重置数据。恢复数据库前先冻结本站写入并保留现库、WAL 和 uploads，使用独立副本演练，确认备份日期以及可能丢失的后续写入。
