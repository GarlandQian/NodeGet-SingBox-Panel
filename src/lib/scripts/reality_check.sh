set -eu

if [ "$#" -eq 0 ]; then
  echo "NGP_ERROR=missing_targets"
  exit 1
fi

if command -v python3 >/dev/null 2>&1 && python3 -c 'import ssl, concurrent.futures; assert ssl.HAS_TLSv1_3 and ssl.HAS_ALPN' 2>/dev/null; then
  exec python3 - "$@" <<'PY'
import concurrent.futures
import http.client
import socket
import ssl
import sys
import time


def clean_detail(value):
    text = str(value or "").replace("\r", " ").replace("\n", " ").replace("|", "/")
    return " ".join(text.split())[:160]


def detect_cdn(hdrs):
    srv = hdrs.get("server", "").lower()
    via = hdrs.get("via", "").lower()
    served = hdrs.get("x-served-by", "").lower()
    if "cf-ray" in hdrs or "cf-cache-status" in hdrs or "cloudflare" in srv:
        return "CF"
    if "x-akamai-transformed" in hdrs or "akamai-grn" in hdrs or "akamai" in srv:
        return "Akamai"
    if "x-fastly-request-id" in hdrs or "fastly-restarts" in hdrs or "fastly" in srv or "cache-" in served:
        return "Fastly"
    if "x-amz-cf-id" in hdrs or "x-amz-cf-pop" in hdrs or "cloudfront" in via or "cloudfront" in srv:
        return "CloudFront"
    if any(k in hdrs for k in ("x-iinfo", "x-sucuri-id", "x-azure-ref", "x-vercel-id", "x-nf-request-id", "x-pantheon-styx-hostname")):
        return "OtherCDN"
    return "Direct"


items = sys.argv[1:]
check_http = len(items) <= 6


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
                detail = ""
                http_code = ""
                cdn = ""
                if status == "ok" and check_http:
                    try:
                        http_ctx = ssl.create_default_context()
                        conn = http.client.HTTPSConnection(host, port=port, timeout=2.5, context=http_ctx)
                        try:
                            conn.request("HEAD", "/", headers={"User-Agent": "Mozilla/5.0"})
                            resp = conn.getresponse()
                            http_code = str(resp.status)
                            hdrs = {k.lower(): v for k, v in resp.getheaders()}
                            cdn = detect_cdn(hdrs)
                            if resp.status in (301, 302, 307, 308):
                                loc = hdrs.get("location", "")
                                if loc:
                                    detail = clean_detail(loc)
                        finally:
                            conn.close()
                    except Exception:
                        pass
                return f"NGP_TLS_ITEM={host}|{port}|{status}|{alpn}|{elapsed:.6f}|{detail}|{http_code}|{cdn}"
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
    return f"NGP_TLS_ITEM={host}|{port}|{status}|none||{detail}||"


with concurrent.futures.ThreadPoolExecutor(max_workers=min(12, max(1, len(items)))) as pool:
    for line in pool.map(probe, items):
        print(line)
PY
fi

command -v curl >/dev/null 2>&1 || { echo "节点需要支持 TLS 1.3 和 HTTP/2 的 Python 3 或 curl" >&2; exit 1; }

detect_cdn_headers() {
  hfile="$1"
  if grep -qiE '^(cf-ray|cf-cache-status):|^server:.*cloudflare' "$hfile"; then
    echo "CF"
  elif grep -qiE '^(x-akamai-transformed|akamai-grn):|^server:.*akamai' "$hfile"; then
    echo "Akamai"
  elif grep -qiE '^(x-fastly-request-id|fastly-restarts):|^server:.*fastly|^x-served-by:.*cache-' "$hfile"; then
    echo "Fastly"
  elif grep -qiE '^(x-amz-cf-id|x-amz-cf-pop):|^(via|server):.*cloudfront' "$hfile"; then
    echo "CloudFront"
  elif grep -qiE '^(x-iinfo|x-sucuri-id|x-azure-ref|x-vercel-id|x-nf-request-id|x-pantheon-styx-hostname):' "$hfile"; then
    echo "OtherCDN"
  else
    echo "Direct"
  fi
}

err_file="$(mktemp)"
hdr_file="$(mktemp)"
trap 'rm -f "$err_file" "$hdr_file"' EXIT

for item in "$@"; do
  host="${item%:*}"
  port="${item##*:}"
  : > "$hdr_file"
  rc=0
  out="$(curl --disable --silent --show-error --head --output /dev/null --noproxy '*' \
    -D "$hdr_file" \
    --tlsv1.3 --tls-max 1.3 --http2 --connect-timeout 5 --max-time 8 \
    --write-out '%{http_version} %{time_appconnect} %{http_code}' -- "https://$host:$port/" 2>"$err_file")" || rc=$?
  http_code=""
  cdn=""
  if [ "$rc" -eq 0 ]; then
    http_ver="${out%% *}"
    rest="${out#* }"
    if [ "$rest" = "$out" ]; then
      elapsed=""
    else
      elapsed="${rest%% *}"
      http_code="${rest#* }"
      if [ "$http_code" = "$rest" ] || [ "$http_code" = "000" ]; then
        http_code=""
      fi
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
    if [ "$status" = "ok" ] && [ -s "$hdr_file" ]; then
      cdn="$(detect_cdn_headers "$hdr_file")"
      case "$http_code" in
        301|302|307|308)
          detail="$(grep -i '^location:' "$hdr_file" | head -n 1 | sed 's/^[^:]*:[[:space:]]*//' | tr '\r\n|' '  /' | sed 's/[[:space:]]*$//' | cut -c1-160)" || detail=""
          ;;
      esac
    fi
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
  printf 'NGP_TLS_ITEM=%s|%s|%s|%s|%s|%s|%s|%s\n' "$host" "$port" "$status" "$alpn" "$elapsed" "$detail" "$http_code" "$cdn"
done
