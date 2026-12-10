set -eu
if command -v python3 >/dev/null 2>&1 && python3 -c 'import ssl; assert ssl.HAS_TLSv1_3 and ssl.HAS_ALPN' 2>/dev/null; then
  exec python3 - "$1" "$2" <<'PY'
import socket
import ssl
import sys
import time

host, port = sys.argv[1:]
context = ssl.create_default_context()
context.minimum_version = ssl.TLSVersion.TLSv1_3
context.set_alpn_protocols(["h2", "http/1.1"])
try:
    start = time.monotonic()
    with socket.create_connection((host, int(port)), timeout=5) as sock:
        with context.wrap_socket(sock, server_hostname=host) as tls:
            alpn = tls.selected_alpn_protocol()
            version = {"h2": "2", "http/1.1": "1.1"}.get(alpn, "none")
            print(f"NGP_TLS_CHECK={version} {time.monotonic() - start:.6f}")
except OSError as error:
    sys.exit(str(error))
PY
fi
command -v curl >/dev/null 2>&1 || { echo "节点需要支持 TLS 1.3 和 HTTP/2 的 Python 3 或 curl" >&2; exit 1; }
exec curl --disable --silent --show-error --head --output /dev/null --noproxy '*' \
  --tlsv1.3 --tls-max 1.3 --http2 --connect-timeout 5 --max-time 10 \
  --write-out 'NGP_TLS_CHECK=%{http_version} %{time_appconnect}' -- "https://$1:$2/"
