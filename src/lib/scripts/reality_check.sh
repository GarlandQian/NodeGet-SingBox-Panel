set -eu

if [ "$#" -eq 0 ]; then
  echo "NGP_ERROR=missing_targets"
  exit 1
fi

if command -v python3 >/dev/null 2>&1 && python3 -c 'import ssl, concurrent.futures; assert ssl.HAS_TLSv1_3 and ssl.HAS_ALPN' 2>/dev/null; then
  exec python3 - "$@" <<'PY'
import concurrent.futures
import socket
import ssl
import sys
import time


def clean_detail(value):
    text = str(value or "").replace("\r", " ").replace("\n", " ").replace("|", "/")
    return " ".join(text.split())[:160]


def probe(item):
    host, port_text = item.rsplit(":", 1)
    port = int(port_text)
    context = ssl.create_default_context()
    context.minimum_version = ssl.TLSVersion.TLSv1_3
    context.set_alpn_protocols(["h2", "http/1.1"])
    start = time.monotonic()
    try:
        with socket.create_connection((host, port), timeout=5) as sock:
            sock.settimeout(5)
            with context.wrap_socket(sock, server_hostname=host) as tls:
                alpn = tls.selected_alpn_protocol() or "none"
                status = "ok" if alpn == "h2" else "no_h2"
                elapsed = time.monotonic() - start
                return f"NGP_TLS_ITEM={host}|{port}|{status}|{alpn}|{elapsed:.6f}|"
    except socket.gaierror as error:
        status, detail = "dns_failed", clean_detail(error)
    except (TimeoutError, socket.timeout) as error:
        status, detail = "timeout", clean_detail(error)
    except ssl.SSLCertVerificationError as error:
        status, detail = "cert_invalid", clean_detail(error)
    except ssl.SSLError as error:
        status, detail = "tls_failed", clean_detail(error)
    except OSError as error:
        status, detail = "connect_failed", clean_detail(error)
    except Exception as error:
        status, detail = "error", clean_detail(error)
    return f"NGP_TLS_ITEM={host}|{port}|{status}|none||{detail}"


items = sys.argv[1:]
with concurrent.futures.ThreadPoolExecutor(max_workers=min(8, max(1, len(items)))) as pool:
    for line in pool.map(probe, items):
        print(line)
PY
fi

command -v curl >/dev/null 2>&1 || { echo "节点需要支持 TLS 1.3 和 HTTP/2 的 Python 3 或 curl" >&2; exit 1; }

err_file="$(mktemp)"
trap 'rm -f "$err_file"' EXIT

for item in "$@"; do
  host="${item%:*}"
  port="${item##*:}"
  rc=0
  out="$(curl --disable --silent --show-error --head --output /dev/null --noproxy '*' \
    --tlsv1.3 --tls-max 1.3 --http2 --connect-timeout 5 --max-time 8 \
    --write-out '%{http_version} %{time_appconnect}' -- "https://$host:$port/" 2>"$err_file")" || rc=$?
  if [ "$rc" -eq 0 ]; then
    http_ver="${out%% *}"
    elapsed="${out#* }"
    if [ "$elapsed" = "$out" ]; then
      elapsed=""
    fi
    case "$http_ver" in
      2|2.0)
        status="ok"
        alpn="h2"
        ;;
      1.1)
        status="no_h2"
        alpn="http/1.1"
        ;;
      *)
        status="no_h2"
        alpn="none"
        ;;
    esac
    detail=""
  else
    case "$rc" in
      6) status="dns_failed" ;;
      7) status="connect_failed" ;;
      28) status="timeout" ;;
      60) status="cert_invalid" ;;
      35|51|58|59|66|77|83|90|91) status="tls_failed" ;;
      *) status="error" ;;
    esac
    alpn="none"
    elapsed=""
    detail="$(tr '\r\n|' '  /' < "$err_file" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//' | cut -c1-160)" || detail=""
  fi
  printf 'NGP_TLS_ITEM=%s|%s|%s|%s|%s|%s\n' "$host" "$port" "$status" "$alpn" "$elapsed" "$detail"
done
