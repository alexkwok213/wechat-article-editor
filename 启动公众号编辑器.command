#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
port="${WECHAT_EDITOR_PORT:-4317}"
url="http://127.0.0.1:$port/"
if curl -fsS --max-time 2 "${url}ai-guide" | /usr/bin/grep -q '^# 公众号编辑器 AI'; then
  open "$url"
  exit 0
fi
npm run build
node server.mjs &
editor_pid=$!
trap 'kill "$editor_pid" 2>/dev/null || true' EXIT
for attempt in {1..50}; do
  kill -0 "$editor_pid" 2>/dev/null || exit 1
  if curl -fsS --max-time 1 "${url}ai-guide" 2>/dev/null | /usr/bin/grep -q '^# 公众号编辑器 AI'; then
    open "$url"
    wait "$editor_pid"
    exit $?
  fi
  sleep 0.2
done
print -u2 '启动超时，请检查本机终端中的错误信息。'
exit 1
