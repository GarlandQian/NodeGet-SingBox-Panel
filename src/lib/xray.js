import { getEntryEngine, getProtocol } from "./protocols";
import { makeInboundTag } from "./inbound";
import { formatHostPort } from "./singbox";
import { XHTTP_XMUX } from "./xhttp";

export const XRAY_RELEASE = "v26.10.21";
export const MIHOMO_BASELINE = "v1.19.33";
export const XHTTP_PROTOCOL = "vless-xhttp-reality";
export const XHTTP_TLS_PROTOCOL = "vless-xhttp-tls";

function validateXhttpConnection(form) {
  const port = Number(form.endpointPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("XHTTP 端口必须是 1–65535 的整数");
  }
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(String(form.uuid).trim())) {
    throw new Error("XHTTP UUID 格式无效");
  }
  if (!String(form.path || "").startsWith("/")) throw new Error("XHTTP 路径需以 / 开头");
  if (!form.handshakeHost || /[\s/:]/.test(form.handshakeHost)) throw new Error("XHTTP SNI 必须是有效域名");
}

function validateShortId(shortId) {
  if (!/^(?:[0-9a-f]{2}){1,8}$/i.test(String(shortId).trim())) {
    throw new Error("XHTTP Short ID 必须为 2–16 位偶数长度十六进制");
  }
}

export function validateXhttpForm(form, protocolId = XHTTP_PROTOCOL) {
  validateXhttpConnection(form);
  if (form.nextHopEnabled) throw new Error("首版 XHTTP 仅支持本机直出，不支持下一跳节点");
  if (protocolId === XHTTP_TLS_PROTOCOL) {
    if (![form.certPath, form.keyPath].every((path) => path?.trim().startsWith("/"))) {
      throw new Error("XHTTP TLS 证书和私钥需使用节点上的绝对路径");
    }
  } else if (protocolId === XHTTP_PROTOCOL) {
    validateShortId(form.shortId);
    const port = Number(form.handshakePort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("XHTTP SNI 端口必须是 1–65535 的整数");
  } else {
    throw new Error("不支持的 XHTTP 协议");
  }
}

function xhttpSecurity(protocolId, form) {
  if (protocolId === XHTTP_TLS_PROTOCOL) {
    return {
      security: "tls",
      tlsSettings: {
        alpn: ["h2", "http/1.1"],
        certificates: [{ certificateFile: form.certPath.trim(), keyFile: form.keyPath.trim() }],
      },
    };
  }
  if (!/^[A-Za-z0-9_-]{43}$/.test(form.privateKey || "")) throw new Error("XHTTP 缺少有效的 Reality 私钥");
  return {
    security: "reality",
    realitySettings: {
      show: false,
      target: formatHostPort(form.handshakeHost.trim(), Number(form.handshakePort)),
      xver: 0,
      serverNames: [form.handshakeHost.trim()],
      privateKey: form.privateKey,
      shortIds: [form.shortId.trim()],
    },
  };
}

export function buildXrayInbound(protocolId, form) {
  validateXhttpForm(form, protocolId);
  return {
    tag: makeInboundTag(protocolId, Number(form.endpointPort)),
    listen: "::",
    port: Number(form.endpointPort),
    protocol: "vless",
    settings: {
      clients: [{ id: form.uuid.trim() }],
      decryption: "none",
    },
    streamSettings: {
      network: "xhttp",
      ...xhttpSecurity(protocolId, form),
      xhttpSettings: {
        path: form.path.trim(),
        mode: getProtocol(protocolId).xhttpMode,
        ...(form.transportHost?.trim() ? { host: form.transportHost.trim() } : {}),
      },
    },
  };
}

export function buildXrayConfig(entries, base = null, previousEntries = []) {
  const previousTags = new Set(previousEntries.map((entry) => entry.tag));
  const tags = entries.map((entry) => entry.tag);
  const directTag = "nodeget-xray-direct";
  return {
    log: { loglevel: "warning" },
    dns: { servers: ["localhost"], queryStrategy: "UseIP" },
    ...(base || {}),
    inbounds: [...(base?.inbounds || []).filter((entry) => !previousTags.has(entry.tag)), ...entries.map((entry) => {
      if (getEntryEngine(entry) !== "xray") throw new Error("不能将 sing-box 入站写入 Xray 配置");
      const inbound = buildXrayInbound(entry.protocolId, entry.form);
      if (inbound.tag !== entry.tag) throw new Error("XHTTP 元数据 tag 与端口不一致，请重新读取并修复");
      return inbound;
    })],
    outbounds: [
      ...(base?.outbounds || []).filter((entry) => entry.tag !== directTag),
      { tag: directTag, protocol: "freedom", settings: {}, streamSettings: { sockopt: { domainStrategy: "UseIPv4v6" } } },
    ],
    routing: {
      ...(base?.routing || {}),
      rules: [
        ...(tags.length ? [{ type: "field", inboundTag: tags, outboundTag: directTag }] : []),
        ...(base?.routing?.rules || []).filter((rule) => rule.outboundTag !== directTag),
      ],
    },
  };
}

// Sharing XHTTP is supported independently of the sing-box next-hop URI parser.
export function validateXhttpShareUri(uri) {
  const url = new URL(uri);
  const p = url.searchParams;
  const reality = p.get("security") === "reality";
  const protocol = getProtocol(reality ? XHTTP_PROTOCOL : XHTTP_TLS_PROTOCOL);
  if (url.protocol !== "vless:" || !url.hostname || !url.port ||
      p.get("type") !== "xhttp" || p.get("mode") !== protocol.xhttpMode ||
      p.get("alpn") !== "h2" || p.has("flow")) {
    throw new Error("XHTTP 分享 URI 参数不完整或不受支持");
  }
  if (reality) {
    if (p.get("support-x25519mlkem768") !== "true" || !/^[A-Za-z0-9_-]{43}$/.test(p.get("pbk") || "")) {
      throw new Error("XHTTP REALITY 分享 URI 缺少密钥交换参数");
    }
    validateShortId(p.get("sid"));
  } else if (p.get("security") !== "tls" || ["pbk", "sid", "support-x25519mlkem768"].some((key) => p.has(key))) {
    throw new Error("XHTTP TLS 分享 URI 的安全参数不匹配");
  }
  // Check the generated profile, including client-side reuse; do not silently accept lost settings.
  let extra;
  try {
    extra = JSON.parse(p.get("extra"));
  } catch {
    throw new Error("XHTTP 分享 URI 的 TCP 多路复用参数无效");
  }
  const xmux = extra?.xmux;
  if (!extra || Object.keys(extra).length !== 1 || !xmux ||
      Object.keys(xmux).length !== Object.keys(XHTTP_XMUX).length ||
      Object.entries(XHTTP_XMUX).some(([key, value]) => xmux[key] !== value)) {
    throw new Error("XHTTP 分享 URI 缺少完整的 TCP 多路复用参数");
  }
  validateXhttpConnection({
    endpointPort: url.port, uuid: decodeURIComponent(url.username),
    handshakeHost: p.get("sni"), path: p.get("path"),
  });
}
