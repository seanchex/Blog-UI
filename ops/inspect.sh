#!/usr/bin/env bash
# 本机只读。输出可能包含内部地址和密钥，仅在可信终端查看。
export LC_ALL=C
run(){ if command -v "$1" >/dev/null; then "$@"; else echo "Missing: $1" >&2; fi; }
hostnamectl
df -h /
df -ih /
nproc
free -h
run ss -tulpn
run netstat -tulpn
run lsof -nP -iTCP -sTCP:LISTEN
ps -eo user,pid,comm
systemctl list-units --type=service --state=running
systemctl list-sockets
systemctl cat nginx caddy traefik frps frpc wg-quick@wg0
run nginx -T
ls -la /etc/{nginx/{sites-enabled,conf.d},caddy,traefik,frp,wireguard}
run caddy adapt --config /etc/caddy/Caddyfile --pretty
run docker ps -a --format '{{.Names}} {{.Image}} {{.Ports}} {{.Networks}}'
run docker compose ls
run docker network ls
run podman ps
run wg show interfaces
ip -br address
ip rule show
ip route
ip -6 route
run ufw status verbose
run firewall-cmd --list-all-zones
run iptables-save
run ip6tables-save
run nft list ruleset
run certbot certificates
for type in A AAAA CNAME NS CAA; do run dig +noall +answer nanowhale.top "$type"; done
for host in nanowhale.top www.nanowhale.top; do
  getent ahosts "$host"
  curl -sSI --max-time 8 "https://$host/" | grep -Ei '^(HTTP|Server:|Location:|Content-Length:)'
done
