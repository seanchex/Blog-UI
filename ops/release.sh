#!/usr/bin/env bash
# 仅供宿主机 Nginx + Docker Compose 使用。首次接入前必须先核实端口和路径。
set -Eeuo pipefail
umask 077
cd "$(dirname "$0")/.."
cfg=/etc/blog-ui
data=/srv/blog-ui/data
active=$cfg/active.inc
exec 9>"$cfg/release.lock"
flock -n 9
[[ -s $cfg/runtime.env && -d $data ]]
# 此文件仅允许两行数字
mapfile -t ports < "$cfg/ports"
[[ ${#ports[@]} == 2 && ${ports[0]} != "${ports[1]}" ]]
for p in "${ports[@]}"; do [[ $p =~ ^[1-9][0-9]{3,4}$ && $p -ge 1024 && $p -le 65535 ]]; done
line(){ printf 'proxy_pass http://127.0.0.1:%s;\n' "$1"; }
install_route(){ line "$1" > "$active.next"; mv -T "$active.next" "$active"; }
check(){ curl --max-time 6 -fsS "$@" | grep -Fq "\"release\":\"$RELEASE\""; }
mode=${1:-update}
slot=0
if [[ $mode == init ]]; then
  [[ ! -e $active && ! -e $data/blog.sqlite ]]
else
  [[ $mode == update || $mode == rollback ]]
  old=$(cat "$active")
  if [[ $old == "$(line "${ports[0]}")" ]]; then slot=1
  elif [[ $old != "$(line "${ports[1]}")" ]]; then exit 1; fi
  nginx -t
  curl --max-time 6 -fsS "http://127.0.0.1:${ports[1-slot]}/api/health"
  backup=/srv/blog-ui/backups/$(date -u +%Y%m%dT%H%M%SZ)
  mkdir -p "$backup"
  sqlite3 "$data/blog.sqlite" ".backup '$backup/blog.sqlite'"
  [[ $(sqlite3 "$backup/blog.sqlite" 'pragma quick_check') == ok ]]
  cp -a "$data/uploads" "$backup/"
  cp "$active" "$backup/"
fi
export PORT=${ports[slot]}
project="nanowhale-blog-$slot"
if [[ $mode == rollback ]]; then
  export RELEASE=$(cat "$cfg/slot-$slot")
else
  [[ $(git branch --show-current) == main && -z $(git status --porcelain) ]]
  if [[ $mode == update ]]; then
    before=$(git rev-parse HEAD)
    git pull --ff-only origin main
    git diff --quiet "$before" HEAD -- ops/release.sh || { echo "发布脚本已变化，审阅后重新运行"; exit 1; }
    [[ $(git rev-parse HEAD) == "$(git rev-parse origin/main)" ]]
  fi
  export RELEASE=$(git rev-parse HEAD)
  [[ $RELEASE =~ ^[0-9a-f]{40}$ ]]
  if [[ -f $cfg/mcp.env ]]; then export COMPOSE_FILE=compose.yaml:compose.mcp.yaml; fi
  docker compose -p "$project" build web
  docker compose -p "$project" up -d --no-build --wait --wait-timeout 90
fi
check "http://127.0.0.1:$PORT/api/health"
curl --max-time 15 -fsS "http://127.0.0.1:$PORT/" >/dev/null
echo "$RELEASE" > "$cfg/slot-$slot"
if [[ $mode == init ]]; then install_route "$PORT"; echo '候选已就绪。请完成独立虚拟主机配置。'; exit 0; fi
restore(){
  trap - ERR INT TERM
  printf '%s\n' "$old" > "$active.next"
  mv -T "$active.next" "$active"
  nginx -t && systemctl reload nginx
  echo '切换失败，请核验旧入口' >&2
  exit 1
}
trap restore ERR INT TERM
install_route "$PORT"
nginx -t
systemctl reload nginx
verified=no
for i in {1..10}; do
  if check --noproxy '*' --resolve nanowhale.top:443:127.0.0.1 https://nanowhale.top/api/health; then verified=yes; break; fi
  sleep 1
done
[[ $verified == yes ]]
trap - ERR INT TERM
echo "已切换至 $RELEASE，保留上一容器"
