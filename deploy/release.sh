#!/usr/bin/env bash
# 看山有见发布脚本：数据库备份 → 拉取指定基线 → 安装依赖 → 前端构建 → 重启服务 → 健康验证，失败回退上一基线。
# 用法：sudo -u kanshan bash deploy/release.sh [git-ref]   （默认 main）
# 前置：仓库克隆在 /opt/kanshan，systemd 单元 kanshan.service 已安装。
set -euo pipefail

APP_DIR=/opt/kanshan
SERVICE=kanshan.service
REF="${1:-main}"
HEALTH_URL="http://127.0.0.1:3001/health"

fail() { echo "!! $*" >&2; exit 1; }

cd "$APP_DIR"
PREVIOUS=$(git rev-parse HEAD)
echo "==> 当前基线 $PREVIOUS，目标基线 $REF"

# 发布前置校验：只读当前环境，不改变 git、依赖、服务或网络。
# 必须放在 trap rollback ERR 之前：校验失败直接退出，不触发无意义回退。
unit_env=$(systemctl show -p Environment "$SERVICE" 2>/dev/null || true)
unit_path=""
if [[ $unit_env =~ (^|[[:space:]])PATH=([^[:space:]]+) ]]; then
  unit_path="${BASH_REMATCH[2]%\"}"
  unit_path="${unit_path#\"}"
else
  unit_path=$(systemctl cat "$SERVICE" 2>/dev/null | grep -E '^[[:space:]]*Environment=' | sed -n 's/.*PATH=\([^" ]*\).*/\1/p' | tail -n 1 || true)
fi
[ -n "$unit_path" ] || fail "无法从已安装单元 $SERVICE 读取 PATH；请先安装单元并设置 Environment=PATH"

release_node=$(command -v node 2>/dev/null || true)
[ -n "$release_node" ] || fail "发布 shell 找不到 node；请修正 PATH"
[ -x "$release_node" ] || fail "发布 shell 的 node 不可执行：$release_node"

unit_node=$(env PATH="$unit_path" sh -c 'command -v node' 2>/dev/null || true)
[ -n "$unit_node" ] || fail "单元 PATH 找不到 node：$unit_path"
[ -x "$unit_node" ] || fail "单元 PATH 的 node 不可执行：$unit_node"

canonical() { readlink -f "$1" 2>/dev/null || printf '%s' "$1"; }
release_node_real=$(canonical "$release_node")
unit_node_real=$(canonical "$unit_node")
[ "$release_node_real" = "$unit_node_real" ] || fail "发布 shell 与单元解析到不同 node：$release_node_real vs $unit_node_real"

unit_node_dir=$(dirname "$unit_node")
unit_path_trim="${unit_path%/}"
case ":$unit_path_trim:" in
  *":$unit_node_dir:"*) ;;
  *) fail "单元 PATH 不包含 node 所在目录：$unit_node_dir" ;;
esac

echo "==> 发布 shell node：$release_node"
echo "==> 单元 PATH：$unit_path"
echo "==> 单元解析 node：$unit_node（$unit_node_real）"

unit_env_file=$(systemctl cat "$SERVICE" 2>/dev/null | sed -n 's/^[[:space:]]*EnvironmentFile=-\?\([^[:space:]]*\).*/\1/p' | tail -n 1)
[ -n "$unit_env_file" ] && [ -r "$unit_env_file" ] || fail "无法读取 $SERVICE 的 EnvironmentFile"
db_path=$(sed -n 's/^DB_PATH=//p' "$unit_env_file" | tail -n 1)
db_path="${db_path%\"}"; db_path="${db_path#\"}"
case "$db_path" in /*) ;; *) fail "EnvironmentFile 必须提供绝对路径 DB_PATH" ;; esac
[ -f "$db_path" ] || fail "SQLite 数据库不存在：$db_path"
backup_dir=$(dirname "$db_path")/backup
backup_path="$backup_dir/release-$(date +%Y%m%d-%H%M%S)-$PREVIOUS.sqlite"
[ ! -e "$backup_path" ] || fail "备份文件已存在：$backup_path"
umask 077
"$release_node" "$APP_DIR/deploy/backup-db.mjs" "$db_path" "$backup_path" || fail "发布前数据库备份失败，未改动代码或服务"
echo "==> 数据库备份及完整性检查通过：$backup_path"

rollback() {
  trap - ERR
  echo "!! 发布失败，回退至上一基线 $PREVIOUS"
  git checkout --detach "$PREVIOUS" || { echo "!! 代码回退失败，请人工核查"; exit 1; }
  (cd server && npm ci --omit=dev)
  (cd web && npm ci && npm run build)
  sudo systemctl restart "$SERVICE"
  for i in $(seq 1 12); do
    sleep 5
    if curl -fsS "$HEALTH_URL" | grep -q '"ok":true'; then
      echo "!! 已回退上一基线，/health 通过；数据库保留发布前备份，请人工核查"
      exit 1
    fi
  done
  echo "!! 已回退代码但健康检查未通过，请立即人工核查"
  exit 1
}
trap rollback ERR

echo "==> 拉取目标基线"
git fetch --all --prune
git checkout --detach "$REF"

echo "==> 安装依赖（锁文件复现）"
(cd server && npm ci --omit=dev)
(cd web && npm ci)

echo "==> 前端构建"
(cd web && npm run build)

# 发布期间可能仍有旧标签页运行；部署工具应保留上一版被引用的懒加载资源，直到旧入口自然退出。
echo "==> 前端构建完成；若覆盖 dist，请保留上一版被引用的懒加载资源"

echo "==> 重启服务并等待健康检查"
sudo systemctl restart "$SERVICE"
ok=0
for i in $(seq 1 12); do
  sleep 5
  if curl -fsS "$HEALTH_URL" | grep -q '"ok":true'; then ok=1; break; fi
done
[ "$ok" = "1" ] || { echo "!! 健康检查 60 秒内未通过"; exit 1; }

trap - ERR
echo "==> 发布完成：$REF 已上线，/health 通过"
