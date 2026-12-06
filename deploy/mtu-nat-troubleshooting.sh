#!/usr/bin/env bash
# 看山有见 NAT/MTU 黑洞可选排障脚本。
# 仅用于已确认或高度怀疑 NAT/MTU 黑洞的 Linux 环境；不是通用优化，不会被发布流程自动调用。
# 脚本只修改运行时 MTU 与 net.ipv4.tcp_mtu_probing，不写 systemd/sysctl 持久化配置。
set -euo pipefail

STATE_FILE=/run/kanshan-mtu.state
TARGET_MTU=1400

usage() {
  cat <<'EOF'
用法：
  bash deploy/mtu-nat-troubleshooting.sh status <iface>
  bash deploy/mtu-nat-troubleshooting.sh apply  <iface>
  bash deploy/mtu-nat-troubleshooting.sh restore <iface>

status   只读输出当前 MTU、TCP MTU 探测值和已保存原值
apply    需 root；保存原值后设置 MTU 1400 并启用 net.ipv4.tcp_mtu_probing=1
restore  需 root；按保存原值恢复并删除状态文件

适用前提：已确认或高度怀疑 NAT/MTU 黑洞；执行前记录网卡与修改前状态。
不要在没有确认前提的机器上执行，也不要把本脚本加入默认发布流程。
EOF
}

fail() { echo "!! $*" >&2; exit 1; }

require_root() { [ "$(id -u)" -eq 0 ] || fail "apply/restore 需要 root 权限"; }

iface_exists() {
  [ -n "${1:-}" ] || return 1
  ip link show dev "$1" >/dev/null 2>&1
}

read_mtu() { cat "/sys/class/net/$1/mtu"; }
read_probe() { sysctl -n net.ipv4.tcp_mtu_probing; }

assert_number() {
  case "${1:-}" in
    ''|*[!0-9]*) fail "$2 不是有效数字：${1:-<空>}" ;;
  esac
}

show_status() {
  local iface="$1" mtu probe
  iface_exists "$iface" || fail "网卡不存在：$iface"
  mtu=$(read_mtu "$iface")
  probe=$(read_probe)
  echo "iface=$iface mtu=$mtu tcp_mtu_probing=$probe"
  if [ -f "$STATE_FILE" ]; then
    if [ -r "$STATE_FILE" ]; then
      echo "saved: $(tr '\n' ' ' < "$STATE_FILE")"
    else
      echo "saved: 权限不足，需 root 读取 $STATE_FILE"
    fi
  else
    echo "saved: 无（尚未执行 apply）"
  fi
}

save_state() {
  local iface="$1" mtu="$2" probe="$3" tmp
  umask 077
  tmp=$(mktemp "${STATE_FILE}.XXXXXX")
  printf 'iface=%s\nmtu=%s\nprobe=%s\n' "$iface" "$mtu" "$probe" > "$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$STATE_FILE"
}

apply() {
  local iface="$1" mtu probe
  require_root
  iface_exists "$iface" || fail "网卡不存在：$iface"
  mtu=$(read_mtu "$iface")
  probe=$(read_probe)
  assert_number "$mtu" "当前 MTU"
  assert_number "$probe" "当前 tcp_mtu_probing"
  save_state "$iface" "$mtu" "$probe"
  echo "==> 已保存原值：iface=$iface mtu=$mtu tcp_mtu_probing=$probe"

  if ! ip link set dev "$iface" mtu "$TARGET_MTU"; then
    echo "!! 设置 MTU 失败，尝试恢复原值" >&2
    ip link set dev "$iface" mtu "$mtu" || true
    fail "应用失败；状态文件保留在 $STATE_FILE"
  fi
  if ! sysctl -w net.ipv4.tcp_mtu_probing=1 >/dev/null; then
    echo "!! 设置 TCP MTU 探测失败，尝试恢复原值" >&2
    ip link set dev "$iface" mtu "$mtu" || true
    sysctl -w net.ipv4.tcp_mtu_probing="$probe" >/dev/null || true
    fail "应用失败；状态文件保留在 $STATE_FILE"
  fi

  show_status "$iface"
}

restore() {
  local iface="$1" saved_iface saved_mtu saved_probe
  require_root
  iface_exists "$iface" || fail "网卡不存在：$iface"
  [ -f "$STATE_FILE" ] || fail "状态文件不存在：$STATE_FILE；请按验收记录人工恢复，勿猜默认值"

  saved_iface=$(sed -n 's/^iface=//p' "$STATE_FILE")
  saved_mtu=$(sed -n 's/^mtu=//p' "$STATE_FILE")
  saved_probe=$(sed -n 's/^probe=//p' "$STATE_FILE")
  [ "$saved_iface" = "$iface" ] || fail "状态文件网卡为 ${saved_iface:-<空>}，与请求 $iface 不一致；拒绝恢复"
  assert_number "$saved_mtu" "保存的 MTU"
  assert_number "$saved_probe" "保存的 tcp_mtu_probing"
  [ "$saved_probe" -ge 0 ] && [ "$saved_probe" -le 2 ] || fail "保存的 tcp_mtu_probing 越界：$saved_probe"

  ip link set dev "$iface" mtu "$saved_mtu"
  sysctl -w net.ipv4.tcp_mtu_probing="$saved_probe" >/dev/null
  rm -f "$STATE_FILE"
  echo "==> 已恢复原值并删除状态文件"
  show_status "$iface"
}

if [ "$#" -lt 1 ]; then
  usage
  exit 0
fi

cmd="$1"
shift
case "$cmd" in
  apply)
    [ "$#" -eq 1 ] || { usage; exit 1; }
    apply "$1"
    ;;
  status)
    [ "$#" -eq 1 ] || { usage; exit 1; }
    show_status "$1"
    ;;
  restore)
    [ "$#" -eq 1 ] || { usage; exit 1; }
    restore "$1"
    ;;
  -h|--help|help)
    usage
    ;;
  *)
    usage
    exit 1
    ;;
esac
