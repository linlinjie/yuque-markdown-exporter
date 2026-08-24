#!/usr/bin/env bash
# Pack the Chrome extension, fast-forward origin/main, tag, and publish a GitHub Release.
#
# Lessons from shipping v2.1.2–v2.1.8:
# 1. Never create a feature branch from origin/master (that sets upstream to master).
# 2. Fast-forward main with `git push origin HEAD:main`. Never --force main/master.
# 3. `gh` is often missing. GitHub REST + `git credential fill` works.
# 4. urllib HTTPBasicAuthHandler returns 401; send Authorization: Basic instead.
# 5. Never print GitHub username/password/token.
# 6. github.com git HTTPS is flaky (SSL_ERROR_SYSCALL / HTTP2 framing).
#    Set a local proxy first, force HTTP/1.1, and fall back to api.github.com.
# 7. Zip only runtime files. Do not commit dist/, tests/, docs/, or .git.
#
# Usage:
#   scripts/release.sh
#   scripts/release.sh --skip-tests
#   scripts/release.sh --pack-only
#   scripts/release.sh --no-proxy
#   RELEASE_SKIP_PROXY=1 scripts/release.sh

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

SKIP_TESTS=0
PACK_ONLY=0
USE_PROXY=1
DEFAULT_HTTP_PROXY='http://127.0.0.1:7897'
DEFAULT_SOCKS_PROXY='socks5://127.0.0.1:7897'

usage() {
  sed -n '2,20p' "$0"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-tests) SKIP_TESTS=1 ;;
    --pack-only) PACK_ONLY=1 ;;
    --no-proxy) USE_PROXY=0 ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "unknown argument: $1" >&2
      exit 1
      ;;
  esac
  shift
done

apply_proxy() {
  if [[ "$USE_PROXY" -eq 0 || -n "${RELEASE_SKIP_PROXY:-}" ]]; then
    echo 'proxy: skipped'
    return
  fi
  if [[ -n "${https_proxy:-}${http_proxy:-}${HTTPS_PROXY:-}${HTTP_PROXY:-}" ]]; then
    echo "proxy: keep existing https_proxy=${https_proxy:-${HTTPS_PROXY:-}}"
    return
  fi
  export http_proxy="$DEFAULT_HTTP_PROXY"
  export https_proxy="$DEFAULT_HTTP_PROXY"
  export HTTP_PROXY="$DEFAULT_HTTP_PROXY"
  export HTTPS_PROXY="$DEFAULT_HTTP_PROXY"
  export all_proxy="$DEFAULT_SOCKS_PROXY"
  export ALL_PROXY="$DEFAULT_SOCKS_PROXY"
  echo "proxy: $https_proxy"
}

git_http() {
  env GIT_HTTP_VERSION=HTTP/1.1 git -c http.version=HTTP/1.1 "$@"
}

read_version() {
  python3 - << 'PY'
import json
pkg = json.load(open('package.json'))
man = json.load(open('manifest.json'))
if pkg['version'] != man['version']:
    raise SystemExit(f'version mismatch package={pkg["version"]} manifest={man["version"]}')
print(pkg['version'])
PY
}

pack_zip() {
  local version="$1"
  local zip_name="yuque-markdown-exporter-${version}.zip"
  rm -rf dist
  mkdir -p dist/yuque-markdown-exporter
  cp manifest.json dist/yuque-markdown-exporter/
  cp -R background content lib popup viewer dist/yuque-markdown-exporter/
  (
    cd dist
    zip -qr "$zip_name" yuque-markdown-exporter
  )
  if unzip -l "dist/${zip_name}" | grep -E 'tests/|docs/|\.git' >/dev/null; then
    echo 'zip contains tests/docs/.git' >&2
    exit 1
  fi
  python3 - << PY
import json
version = json.load(open('dist/yuque-markdown-exporter/manifest.json'))['version']
print(f'packed dist/yuque-markdown-exporter-${version}.zip ({version})')
PY
}

default_notes() {
  local version="$1"
  local previous
  previous="$(git tag --list 'v*' --sort=-v:refname | awk -v cur="v${version}" '$0 != cur { print; exit }')"
  local range='HEAD'
  if [[ -n "$previous" ]]; then
    range="${previous}..HEAD"
  fi
  cat << EOF
## 语雀 Markdown 导出器 v${version}

Chrome 扩展安装包。解压后在 \`chrome://extensions/\` 打开开发者模式，选择「加载已解压的扩展程序」，指向解压出的 \`yuque-markdown-exporter\` 文件夹。

### 本版本

$(git log --reverse --format='- %s' "$range")

### 安装

1. 下载下方 \`yuque-markdown-exporter-${version}.zip\`
2. 解压
3. Chrome 打开 \`chrome://extensions/\`
4. 打开「开发者模式」
5. 「加载已解压的扩展程序」并选择 \`yuque-markdown-exporter\` 目录
6. 已安装旧版的请覆盖加载，然后刷新语雀标签页
EOF
}

apply_proxy
VERSION="$(read_version)"
TAG="v${VERSION}"
SHA="$(git rev-parse HEAD)"
echo "version ${VERSION}"
echo "commit ${SHA}"

if [[ "$SKIP_TESTS" -eq 0 ]]; then
  npm test
fi

pack_zip "$VERSION"
if [[ "$PACK_ONLY" -eq 1 ]]; then
  exit 0
fi

if git show-ref --verify --quiet "refs/heads/master" && [[ "$(git branch --show-current)" == 'master' ]]; then
  echo 'REFUSED: do not release from master' >&2
  exit 1
fi

NOTES="$(default_notes "$VERSION")"
ZIP_PATH="dist/yuque-markdown-exporter-${VERSION}.zip"

if git_http fetch origin main; then
  if ! git merge-base --is-ancestor origin/main HEAD; then
    echo 'NOT_FF: origin/main is not an ancestor of HEAD' >&2
    git log --oneline HEAD..origin/main
    exit 1
  fi
  if git_http push origin "HEAD:main"; then
    echo 'pushed HEAD:main'
  else
    echo 'git push HEAD:main failed; API will fast-forward main'
  fi
else
  echo 'git fetch origin main failed; API will fast-forward main'
fi

if git rev-parse "$TAG" >/dev/null 2>&1; then
  echo "local tag ${TAG} exists"
else
  git tag -a "$TAG" -m "$TAG"
  echo "created local tag ${TAG}"
fi

if git_http push origin "$TAG"; then
  echo "pushed tag ${TAG}"
else
  echo "git push ${TAG} failed; API will create the tag"
fi

python3 "$ROOT/scripts/github_release.py" \
  --sha "$SHA" \
  --tag "$TAG" \
  --zip "$ZIP_PATH" \
  --notes "$NOTES"

echo "release page: https://github.com/linlinjie/yuque-markdown-exporter/releases/tag/${TAG}"
echo "zip: https://github.com/linlinjie/yuque-markdown-exporter/releases/download/${TAG}/yuque-markdown-exporter-${VERSION}.zip"
