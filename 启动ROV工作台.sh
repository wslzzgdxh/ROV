#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "未检测到 Node.js。请先安装 Node.js 22.12 或更新的 LTS 版本：https://nodejs.org/"
  exit 1
fi

node -e 'const [a,b]=process.versions.node.split(".").map(Number);if(!(a>22||(a===22&&b>=12))){console.error("需要 Node.js 22.12 或更新的主版本，当前为 "+process.versions.node);process.exit(1)}'

echo "正在安装项目依赖……"
lock_hash="$(node -e 'process.stdout.write(require("crypto").createHash("sha256").update(require("fs").readFileSync("package-lock.json")).digest("hex"))')"
installed_hash="$(cat node_modules/.rov-lock-hash 2>/dev/null || true)"
if [[ "$lock_hash" != "$installed_hash" ]]; then
  npm ci
  printf '%s\n' "$lock_hash" > node_modules/.rov-lock-hash
fi

url="http://127.0.0.1:5173"
if command -v xdg-open >/dev/null 2>&1; then
  (sleep 2; xdg-open "$url" >/dev/null 2>&1 || true) &
elif command -v open >/dev/null 2>&1; then
  (sleep 2; open "$url" >/dev/null 2>&1 || true) &
fi

echo "ROV 工作台正在启动：$url"
echo "仿真驾驶页面：$url/simulation.html"
echo "按 Ctrl+C 停止服务。"
npm run dev
