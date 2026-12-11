set -eu

URL="https://raw.githubusercontent.com/CatEacc/vps-xray-runbook/main/SNI_STATUS.md"

if command -v curl >/dev/null 2>&1; then
  exec curl -fsSL --connect-timeout 6 --max-time 15 "$URL"
fi

if command -v python3 >/dev/null 2>&1; then
  exec python3 - "$URL" <<'PY'
import sys
import urllib.request

req = urllib.request.Request(sys.argv[1], headers={"User-Agent": "nodeget-singbox-panel/1.0"})
with urllib.request.urlopen(req, timeout=15) as resp:
    sys.stdout.write(resp.read().decode("utf-8", errors="replace"))
PY
fi

echo "节点需要 curl 或 python3 才能获取最新 SNI 清单" >&2
exit 1
