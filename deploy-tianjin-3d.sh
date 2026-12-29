#!/usr/bin/env bash
# 天津3D双站同步部署: ppsharon.top/tianjin-3d/ + dangjian.work
# 用法: bash deploy-tianjin-3d.sh "提交说明"
# token 从仓库根 .deploy-secrets（不入库）或环境变量 CLOUDFLARE_API_TOKEN 读取

set -e
cd "$(dirname "$0")"

MSG="${1:-天津3D更新}"

# 读取 token（.deploy-secrets 格式: CLOUDFLARE_API_TOKEN=xxx）
if [ -f .deploy-secrets ]; then set -a; . ./.deploy-secrets; set +a; fi
if [ -z "$CLOUDFLARE_API_TOKEN" ]; then
  echo "❌ 缺少 CLOUDFLARE_API_TOKEN（写入 .deploy-secrets 或 export）"; exit 1
fi

echo "==> 提交并推送"
git add public/tianjin-3d/
git commit -m "天津3D: $MSG" || echo "（无改动，跳过提交）"
git push

echo "==> 部署到 chenxu-portfolio (www.ppsharon.top/tianjin-3d/)"
CLOUDFLARE_API_TOKEN="$CLOUDFLARE_API_TOKEN" npx wrangler pages deploy public --project-name=chenxu-portfolio

echo "==> 部署到 tianjin-3d (dangjian.work, functions 在静态目录外)"
TMPD=$(mktemp -d)
cp -r public/tianjin-3d "$TMPD/dist"
cp -r tianjin-3d/functions "$TMPD/functions"
(cd "$TMPD" && CLOUDFLARE_API_TOKEN="$CLOUDFLARE_API_TOKEN" npx wrangler pages deploy dist --project-name=tianjin-3d)
rm -rf "$TMPD"

echo "==> 验证"
curl -s https://www.ppsharon.top/tianjin-3d/ | grep -c "天规总院建筑设计一院" || true
curl -s https://dangjian.work/ | grep -c "天规总院建筑设计一院" || true
echo "✅ 双站同步完成: https://www.ppsharon.top/tianjin-3d/ + https://dangjian.work"
