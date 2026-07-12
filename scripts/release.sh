#!/usr/bin/env bash
# 本地辅助：校验版本、生成 changelog 草稿、打 annotated tag。
# 默认不 push；加 --push 才会推送到 origin。
# 用法：
#   bash scripts/release.sh 0.1.0
#   bash scripts/release.sh 0.1.0 --push
#   bash scripts/release.sh 0.2.0 --notes "修复日志分页"

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "error: 当前目录不是 git 仓库，请先 git init" >&2
  exit 1
fi

if [[ $# -lt 1 ]]; then
  echo "usage: $0 <version> [--push] [--notes \"...\"]" >&2
  exit 1
fi

VERSION="$1"
shift
PUSH=0
NOTES=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --push) PUSH=1; shift ;;
    --notes) NOTES="${2:-}"; shift 2 ;;
    *) echo "unknown arg: $1" >&2; exit 1 ;;
  esac
done

# 允许传入 v0.1.0 或 0.1.0
VERSION="${VERSION#v}"
TAG="v${VERSION}"

if ! [[ "$VERSION" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-([0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*))?(\+([0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*))?$ ]]; then
  echo "error: version 格式应为 x.y.z，当前: $VERSION" >&2
  exit 1
fi

if git rev-parse "$TAG" >/dev/null 2>&1; then
  echo "error: tag 已存在: $TAG" >&2
  exit 1
fi

if [[ -n "$(git status --porcelain)" ]]; then
  echo "error: 工作区有未提交变更，请先 commit" >&2
  git status --short
  exit 1
fi

echo "==> 同步 package.json / package-lock.json / tauri.conf.json / Cargo.toml 版本为 ${VERSION}"
node -e "
  const fs = require('fs');
  const v = process.argv[1];
  const pkg = JSON.parse(fs.readFileSync('package.json','utf8'));
  pkg.version = v;
  fs.writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');
  const lockPath = 'package-lock.json';
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  lock.version = v;
  if (lock.packages && lock.packages['']) lock.packages[''].version = v;
  fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n');
  const confPath = 'src-tauri/tauri.conf.json';
  const conf = JSON.parse(fs.readFileSync(confPath,'utf8'));
  conf.version = v;
  fs.writeFileSync(confPath, JSON.stringify(conf, null, 2) + '\n');
  let cargo = fs.readFileSync('src-tauri/Cargo.toml','utf8');
  cargo = cargo.replace(/^version = \".*\"/m, 'version = \"' + v + '\"');
  fs.writeFileSync('src-tauri/Cargo.toml', cargo);
" "$VERSION"

echo "==> 生成 CHANGELOG 片段"
PREV="$(git describe --tags --abbrev=0 2>/dev/null || true)"
RANGE="${PREV:+$PREV..}HEAD"
CHANGELOG_FILE="$(mktemp)"
{
  echo "## ${TAG}"
  echo
  if [[ -n "$NOTES" ]]; then
    echo "$NOTES"
    echo
  fi
  echo "### Commits"
  if [[ -n "$PREV" ]]; then
    git log --pretty=format:'- %s (%h)' "${PREV}..HEAD"
  else
    git log --pretty=format:'- %s (%h)'
  fi
  echo
  echo
  echo "### Build"
  echo "- Windows 安装包由 GitHub Actions \`release.yml\` 在 tag push 后自动构建。"
  echo "- 运行 \`npm run verify\` 的结果以 CI 日志为准。"
} >"$CHANGELOG_FILE"

echo "----- release notes preview -----"
cat "$CHANGELOG_FILE"
echo "---------------------------------"

if git diff --quiet -- package.json package-lock.json src-tauri/tauri.conf.json src-tauri/Cargo.toml; then
  echo "==> 版本文件无 diff（可能已是 ${VERSION}）"
else
  git add package.json package-lock.json src-tauri/tauri.conf.json src-tauri/Cargo.toml
  git commit -m "chore(release): ${TAG}"
fi

echo "==> 创建 annotated tag ${TAG}"
git tag -a "$TAG" -F "$CHANGELOG_FILE"
rm -f "$CHANGELOG_FILE"

echo
echo "已创建本地 tag: ${TAG}"
echo "下一步（需要你确认后再做）："
echo "  1) 在 GitHub 建空仓库并设置 remote："
echo "       git remote add origin git@github.com:<you>/GatewayAPI.git"
echo "  2) 推送主分支与 tag 触发发版："
echo "       git push -u origin HEAD"
echo "       git push origin ${TAG}"
echo "  3) 或仅推送 tag："
echo "       git push origin ${TAG}"
echo
echo "仓库 Secrets（可选签名）：WINDOWS_CERTIFICATE / WINDOWS_CERTIFICATE_PASSWORD"
echo "详见 certificates/README.md 与 docs/release.md"

if [[ "$PUSH" -eq 1 ]]; then
  if ! git remote get-url origin >/dev/null 2>&1; then
    echo "error: 未配置 origin，无法 --push" >&2
    exit 1
  fi
  echo "==> git push origin HEAD && git push origin ${TAG}"
  git push origin HEAD
  git push origin "$TAG"
  echo "已推送。请到 GitHub Actions 查看 Release 工作流。"
fi
