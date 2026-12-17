#!/usr/bin/env bash
# Install a reviewed copy outside the Git checkout. Run as root.
set -Eeuo pipefail
umask 077
cfg=/etc/blog-ui
root=/srv/blog-ui
src=$root/blogbuild/src
active=$cfg/active.inc
mode=${1:?init, update or rollback}
exec 9>"$cfg/release.lock"
flock -n 9
[[ $EUID == 0 && -s $cfg/runtime.env && -d $root/data/uploads ]]
mapfile -t ports < "$cfg/ports"
[[ ${#ports[@]} == 2 && ${ports[0]} != "${ports[1]}" ]]
for p in "${ports[@]}"; do [[ $p =~ ^[1-9][0-9]{3,4}$ && $p -ge 1024 && $p -le 65535 ]]; done
line(){ printf 'proxy_pass http://127.0.0.1:%s;\n' "$1"; }
route(){ line "$1" > "$active.next"; mv -T "$active.next" "$active"; }
local_get(){ curl --noproxy '*' -fsS --max-time 10 "$@"; }
check(){ local_get "$1/api/health" | grep -Fq "\"release\":\"$2\""; }
edge(){ local_get --resolve nanowhale.top:443:127.0.0.1 https://nanowhale.top/api/health | grep -Fq "\"release\":\"$1\""; }
www(){ local_get --resolve www.nanowhale.top:443:127.0.0.1 https://www.nanowhale.top/ | sha256sum; }
rev(){ sed -n 's/^RELEASE=//p' "$cfg/$1.env"; }
gitbuild(){ runuser -u blogbuild -- git -C "$src" "$@"; }
target=${ports[0]}
if [[ $mode == init ]]; then
  [[ ! -e $active && ! -e $root/data/blog.sqlite && ! -e $root/slots/$target ]]
else
  [[ $mode == update || $mode == rollback ]]
  old=$(cat "$active")
  if [[ $old == "$(line "${ports[0]}")" ]]; then
    current=${ports[0]}; target=${ports[1]}
  elif [[ $old == "$(line "${ports[1]}")" ]]; then
    current=${ports[1]}
  else exit 1; fi
  nginx -t
  prior=$(rev "$current")
  [[ $prior =~ ^[a-f0-9]{40}$ ]]
  check "http://127.0.0.1:$current" "$prior"
  edge "$prior"
  baseline=$(www)
  backup=$root/backups/$(date -u +%Y%m%dT%H%M%SZ)
  mkdir "$backup"
  python3 - "$root/data/blog.sqlite" "$backup/blog.sqlite" <<'PY'
import sqlite3,sys
with sqlite3.connect('file:'+sys.argv[1]+'?mode=ro',uri=True) as src, sqlite3.connect(sys.argv[2]) as dst:
    src.backup(dst)
    if dst.execute("pragma quick_check").fetchone()!=("ok",): raise RuntimeError("Invalid backup")
PY
  cp -a "$root/data/uploads" "$active" "$backup/"
fi
slot=$root/slots/$target
unit=blog-ui@$target.service
if [[ $mode == rollback ]]; then
  release=$(rev "$target")
  [[ $release =~ ^[0-9a-f]{40}$ ]]
  systemctl start "$unit"
else
  release=${2:?Supply the reviewed full commit SHA}
  [[ $release =~ ^[0-9a-f]{40}$ ]]
  [[ $(gitbuild branch --show-current) == main && -z $(gitbuild status --porcelain) ]]
  gitbuild pull --ff-only origin main
  [[ $(gitbuild rev-parse HEAD) == "$release" && $(gitbuild rev-parse origin/main) == "$release" ]]
  cmp "$0" "$src/ops/native/release.sh" || { echo '请复核并安装新发布脚本'; exit 1; }
  systemd-run --quiet --wait --collect --pipe --uid=blogbuild -p Nice=12 -p MemoryMax=1050M -p CPUQuota=75% \
    -p "WorkingDirectory=$src" --setenv=HOME=$root/blogbuild --setenv=NEXT_TELEMETRY_DISABLED=1 \
    --setenv=PATH=/opt/blog-ui/node/bin:/usr/bin:/bin --setenv=NODE_OPTIONS=--max-old-space-size=640 \
    /bin/bash -ec 'npm ci --no-fund --no-audit && npm run check && CONTAINER_BUILD=1 npm run build && cp -r public .next/standalone/ && cp -r .next/static .next/standalone/.next/'
  stage=$(mktemp -d "$root/slots/stage.XXXXXX")
  cp -a "$src/.next/standalone/." "$stage/"
  chown -Rh root:blogui "$stage"
  chmod -R u=rwX,g=rX,o= "$stage"
  [[ -f $stage/server.js ]]
  if [[ -d $slot ]]; then
    systemctl stop "$unit"
    mv -T "$slot" "$backup/previous-slot"
  fi
  [[ -z $(ss -H -ltn "sport = :$target") ]]
  mv -T "$stage" "$slot"
  printf 'RELEASE=%s\n' "$release" > "$cfg/$target.env"
  systemctl enable --now "$unit"
fi
url=http://127.0.0.1:$target
for i in {1..30}; do if check "$url" "$release" 2>/dev/null; then break; fi; sleep 1; done
check "$url" "$release"
[[ $(ss -H -ltn "sport = :$target" | awk '{print $4}') == "127.0.0.1:$target" ]]
local_get "$url/" >/dev/null
if [[ $mode == init ]]; then route "$target"; echo "仅回环就绪 $release"; exit 0; fi
restore(){
  trap - ERR INT TERM
  route "$current"
  nginx -t && systemctl reload nginx
  echo '切换异常，已请求恢复旧入口，请复核' >&2
  exit 1
}
trap restore ERR INT TERM
route "$target"
nginx -t
systemctl reload nginx
# New and retiring Nginx workers may overlap during a graceful reload.
stable=0
for i in {1..15}; do
  sleep 1
  if edge "$release" && [[ $(www) == "$baseline" ]]; then
    stable=$((stable+1))
    if [[ $stable == 3 ]]; then break; fi
  else
    echo "等待反代版本与原站校验稳定，第 $i 次检查" >&2
    stable=0
  fi
done
[[ $stable == 3 ]]
trap - ERR INT TERM
echo "切换成功 $release"
