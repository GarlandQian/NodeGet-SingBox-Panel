import { getProtocol } from "./protocols";
import { XHTTP_XMUX, xhttpHost } from "./xhttp";

export function randomHex(byteLength = 8) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function randomBase64(byteLength = 16) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const byte of bytes) bin += String.fromCharCode(byte);
  return btoa(bin);
}

export function shadowsocksPasswordBytes(method) {
  if (
    method === "2022-blake3-aes-256-gcm" ||
    method === "2022-blake3-chacha20-poly1305"
  ) {
    return 32;
  }
  return 16;
}

export function formatHostPort(host, port) {
  const normalizedHost = String(host || "").trim();
  const normalizedPort = String(port || "").trim();
  if (!normalizedHost) return "";
  if (normalizedHost.includes(":") && !normalizedHost.startsWith("[")) {
    return `[${normalizedHost}]:${normalizedPort}`;
  }
  return `${normalizedHost}:${normalizedPort}`;
}

function trim(value) {
  return typeof value === "string" ? value.trim() : value;
}

function cleanForm(form) {
  const cleaned = {};
  for (const [key, value] of Object.entries(form || {})) {
    cleaned[key] = trim(value);
  }
  return cleaned;
}

function base64Utf8(value) {
  const bytes = new TextEncoder().encode(String(value ?? ""));
  let bin = "";
  for (const byte of bytes) bin += String.fromCharCode(byte);
  return btoa(bin);
}

function base64UrlUtf8(value) {
  return base64Utf8(value)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function shareHost(form) {
  return form.handshakeHost || form.endpointHost || "";
}

function appendTransportParams(params, protocol, form) {
  if (!protocol.transport || protocol.transport === "tcp") return;
  if (protocol.transport === "xhttp") {
    params.set("path", form.path || "/");
    const host = xhttpHost(protocol, form);
    if (host) params.set("host", host);
    params.set("mode", protocol.xhttpMode);
    params.set("alpn", "h2");
    params.set("fp", "chrome");
    if (protocol.tlsMode === "reality") params.set("support-x25519mlkem768", "true");
    params.set("extra", JSON.stringify({ xmux: XHTTP_XMUX }));
    return;
  }
  if (protocol.transport === "ws" || protocol.transport === "http" || protocol.transport === "httpupgrade") {
    params.set("path", form.path || "/");
    if (form.transportHost) params.set("host", form.transportHost);
    return;
  }
  if (protocol.transport === "grpc") {
    params.set("serviceName", form.serviceName || "");
  }
}

function buildVlessUri(protocol, form, label) {
  const params = new URLSearchParams();
  params.set("encryption", "none");
  if (protocol.tlsMode === "reality") {
    if (protocol.flow) params.set("flow", protocol.flow);
    params.set("security", "reality");
    params.set("sni", shareHost(form));
    params.set("fp", "chrome");
    params.set("pbk", form.publicKey || "");
    params.set("sid", form.shortId);
    if (protocol.transport === "tcp") params.set("spx", "/");
  } else if (protocol.tlsMode === "cert") {
    params.set("security", "tls");
    params.set("sni", shareHost(form));
    if (protocol.transport === "ws" || protocol.transport === "httpupgrade") {
      params.set("alpn", "http/1.1");
    }
  }
  params.set("type", protocol.transport === "tcp" ? "tcp" : protocol.transport);
  if (protocol.transport === "tcp") params.set("headerType", "none");
  appendTransportParams(params, protocol, form);
  return `vless://${form.uuid}@${formatHostPort(form.endpointHost, form.endpointPort)}?${params.toString()}#${encodeURIComponent(label)}`;
}

function buildVmessUri(protocol, form, label) {
  const hostTransports = new Set(["ws", "http", "httpupgrade"]);
  const payload = {
    v: "2",
    ps: label,
    add: form.endpointHost,
    port: String(form.endpointPort),
    id: form.uuid,
    aid: String(form.alterId || 0),
    scy: "auto",
    net: protocol.transport === "tcp" ? "tcp" : protocol.transport,
    type: "none",
    host: hostTransports.has(protocol.transport) ? form.transportHost || "" : "",
    path:
      protocol.transport === "grpc"
        ? form.serviceName || ""
        : hostTransports.has(protocol.transport)
          ? form.path || "/"
          : "",
    tls: protocol.tlsMode === "cert" ? "tls" : "",
    sni: protocol.tlsMode === "cert" ? shareHost(form) : "",
  };
  return `vmess://${base64Utf8(JSON.stringify(payload))}`;
}

function buildTrojanUri(protocol, form, label) {
  const params = new URLSearchParams();
  if (protocol.tlsMode === "cert") {
    params.set("security", "tls");
    params.set("sni", shareHost(form));
    if (protocol.transport === "ws" || protocol.transport === "httpupgrade") {
      params.set("alpn", "http/1.1");
    }
  }
  params.set("type", protocol.transport === "tcp" ? "tcp" : protocol.transport);
  if (protocol.transport === "tcp") params.set("headerType", "none");
  appendTransportParams(params, protocol, form);
  return `trojan://${encodeURIComponent(form.password)}@${formatHostPort(form.endpointHost, form.endpointPort)}?${params.toString()}#${encodeURIComponent(label)}`;
}

function buildShadowsocksUri(form, label) {
  const userInfo = base64UrlUtf8(`${form.method}:${form.password}`);
  return `ss://${userInfo}@${formatHostPort(form.endpointHost, form.endpointPort)}#${encodeURIComponent(label)}`;
}

function buildTuicUri(form, label) {
  const params = new URLSearchParams({ congestion_control: form.congestionControl || "cubic" });
  if (shareHost(form)) params.set("sni", shareHost(form));
  params.set("alpn", "h3");
  return `tuic://${form.uuid}:${encodeURIComponent(form.password)}@${formatHostPort(form.endpointHost, form.endpointPort)}?${params.toString()}#${encodeURIComponent(label)}`;
}

function buildHysteria2Uri(form, label) {
  const params = new URLSearchParams();
  if (shareHost(form)) params.set("sni", shareHost(form));
  params.set("alpn", "h3");
  if (form.upMbps) params.set("upmbps", String(form.upMbps));
  if (form.downMbps) params.set("downmbps", String(form.downMbps));
  if (form.obfsType && form.obfsPassword) {
    params.set("obfs", form.obfsType);
    params.set("obfs-password", form.obfsPassword);
  }
  if (form.portJumpRange) {
    params.set("mport", form.portJumpRange);
  }
  return `hy2://${encodeURIComponent(form.password)}@${formatHostPort(form.endpointHost, form.endpointPort)}?${params.toString()}#${encodeURIComponent(label)}`;
}

function buildAnyTlsUri(form, label) {
  const params = new URLSearchParams();
  if (shareHost(form)) params.set("sni", shareHost(form));
  return `anytls://${encodeURIComponent(form.password)}@${formatHostPort(form.endpointHost, form.endpointPort)}?${params.toString()}#${encodeURIComponent(label)}`;
}

function buildSocksUri(form, label) {
  const userInfo = form.username || form.password
    ? `${encodeURIComponent(form.username || "")}:${encodeURIComponent(form.password || "")}@`
    : "";
  return `socks5://${userInfo}${formatHostPort(form.endpointHost, form.endpointPort)}#${encodeURIComponent(label)}`;
}

export function buildShareUri(protocolId, form, label = "nodeget") {
  const cleaned = cleanForm(form);
  const protocol = getProtocol(protocolId);
  if (!protocol) return "";
  if (protocol.tlsMode === "reality" && !cleaned.publicKey) return "";
  if (protocol.family === "vless") return buildVlessUri(protocol, cleaned, label);
  if (protocol.family === "vmess") return buildVmessUri(protocol, cleaned, label);
  if (protocol.family === "trojan") return buildTrojanUri(protocol, cleaned, label);
  if (protocol.family === "shadowsocks") return buildShadowsocksUri(cleaned, label);
  if (protocol.family === "tuic") return buildTuicUri(cleaned, label);
  if (protocol.family === "hysteria2") return buildHysteria2Uri(cleaned, label);
  if (protocol.family === "anytls") return buildAnyTlsUri(cleaned, label);
  if (protocol.family === "socks") return buildSocksUri(cleaned, label);
  return "";
}

export function buildConnectionDetails(protocolId, form) {
  const cleaned = cleanForm(form);
  const protocol = getProtocol(protocolId);
  if (!protocol) return [];
  const details = [
    ["协议", protocol.label],
    ["地址", cleaned.endpointHost],
    ["端口", String(cleaned.endpointPort || "")],
  ];
  if (protocol.family === "vless" || protocol.family === "vmess") {
    if (cleaned.uuid) details.push(["UUID", cleaned.uuid]);
  }
  if (protocol.family === "vmess" && cleaned.alterId !== "" && cleaned.alterId != null) {
    details.push(["Alter ID", String(cleaned.alterId)]);
  }
  if (protocol.family === "shadowsocks") {
    if (cleaned.method) details.push(["Method", cleaned.method]);
    if (cleaned.password) details.push(["Password", cleaned.password]);
  }
  if (protocol.family === "trojan" || protocol.family === "hysteria2" || protocol.family === "anytls") {
    if (cleaned.password) details.push(["Password", cleaned.password]);
  }
  if (protocol.family === "tuic") {
    if (cleaned.uuid) details.push(["UUID", cleaned.uuid]);
    if (cleaned.password) details.push(["Password", cleaned.password]);
    if (cleaned.congestionControl) details.push(["CC", cleaned.congestionControl]);
  }
  if (protocol.family === "socks") {
    if (cleaned.username) details.push(["Username", cleaned.username]);
    if (cleaned.password) details.push(["Password", cleaned.password]);
  }
  if (protocol.tlsMode === "cert" || protocol.tlsMode === "reality") {
    if (cleaned.handshakeHost) details.push(["SNI", cleaned.handshakeHost]);
  }
  if (protocol.tlsMode === "reality" && cleaned.publicKey) details.push(["Public Key", cleaned.publicKey]);
  if (protocol.tlsMode === "reality" && cleaned.shortId) details.push(["Short ID", cleaned.shortId]);
  if (protocol.flow) details.push(["Flow", protocol.flow]);
  if (protocol.transport && protocol.transport !== "tcp" && cleaned.path) details.push(["Path", cleaned.path]);
  if (protocol.transport === "grpc" && cleaned.serviceName) details.push(["Service Name", cleaned.serviceName]);
  if (protocol.transport === "xhttp") {
    details.push(["内核", "Xray"], ["Mode", protocol.xhttpMode], ["ALPN", "h2"], ["TCP 多路复用", "XMUX"]);
    const host = xhttpHost(protocol, cleaned);
    if (host) details.push(["Host", host]);
  }
  if ((protocol.transport === "ws" || protocol.transport === "http" || protocol.transport === "httpupgrade") && cleaned.transportHost) {
    details.push(["Host", cleaned.transportHost]);
  }
  if (protocol.family === "hysteria2") {
    if (cleaned.upMbps) details.push(["Up Mbps", String(cleaned.upMbps)]);
    if (cleaned.downMbps) details.push(["Down Mbps", String(cleaned.downMbps)]);
    if (!(Number(cleaned.upMbps) > 0) && !(Number(cleaned.downMbps) > 0)) {
      details.push(["拥塞控制", "BBR（忽略客户端带宽）"]);
    }
    if (cleaned.obfsType) details.push(["Obfs", cleaned.obfsType]);
    if (cleaned.masquerade) details.push(["伪装站点", cleaned.masquerade]);
    if (cleaned.portJumpRange) details.push(["端口跳跃", cleaned.portJumpRange]);
  }
  if (cleaned.abuseGuard === true) {
    details.push(["防滥用规则", "已开启（拦截 BT / TCP 25 / 私网 IP）"]);
  }
  return details;
}
