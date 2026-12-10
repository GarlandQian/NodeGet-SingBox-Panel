import { getProtocol } from "./protocols";

function extractBlock(output, begin, end) {
  const text = String(output || "");
  const start = text.indexOf(begin);
  if (start < 0) return "";
  const contentStart = start + begin.length;
  const stop = text.indexOf(end, contentStart);
  if (stop < 0) return "";
  return text.slice(contentStart, stop).replace(/^\r?\n/, "").replace(/\r?\n$/, "");
}

function stripAnsi(value) {
  return String(value || "").replace(/\[[0-9;?]*[ -/]*[@-~]/g, "");
}

function parseScalars(output) {
  const data = {};
  for (const line of String(output || "").split(/\r?\n/)) {
    const match = line.match(/^NGP_REALITY_([A-Z0-9_]+)=(.*)$/);
    if (match) {
      data[match[1].toLowerCase()] = match[2];
    }
  }
  return data;
}

function parseCsvLine(line) {
  const cells = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    const next = line[i + 1];
    if (char === '"' && quoted && next === '"') {
      current += '"';
      i += 1;
      continue;
    }
    if (char === '"') {
      quoted = !quoted;
      continue;
    }
    if (char === "," && !quoted) {
      cells.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  cells.push(current);
  return cells;
}

function parseCandidateCsv(csv) {
  const lines = String(csv || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length <= 1) return [];
  return lines
    .slice(1)
    .map((line) => {
      const [ip, origin, certDomain, certIssuer, geoCode] = parseCsvLine(line);
      return {
        ip: ip || "",
        origin: origin || "",
        certDomain: certDomain || "",
        certIssuer: certIssuer || "",
        geoCode: geoCode || "",
      };
    })
    .filter((item) => item.ip || item.certDomain);
}

export function parseRealityTargetOutput(output) {
  const cleaned = stripAnsi(output);
  const csv = extractBlock(cleaned, "NGP_REALITY_CSV_BEGIN", "NGP_REALITY_CSV_END");
  const checkerOutput = extractBlock(
    cleaned,
    "NGP_REALITY_CHECK_BEGIN",
    "NGP_REALITY_CHECK_END",
  );
  return {
    ...parseScalars(cleaned),
    candidates: parseCandidateCsv(csv),
    csv,
    checkerOutput: checkerOutput.trim(),
  };
}

export const REALITY_DOMAIN_GROUPS = [
  ["通用", ["addons.mozilla.org", "www.gentoo.org"]],
  ["中国香港", ["www.hku.hk", "www.cityu.edu.hk"]],
  ["中国台湾", ["www.evaair.com", "www.asus.com"]],
  ["日本", ["www.sony.jp", "www.honda.co.jp"]],
  ["新加坡", ["www.nus.edu.sg", "www.smu.edu.sg"]],
  ["韩国", ["www.naver.com", "www.koreanair.com"]],
  ["美国", ["www.stanford.edu", "www.harvard.edu"]],
  ["加拿大", ["www.utoronto.ca", "www.ubc.ca"]],
  ["英国", ["www.cam.ac.uk", "www.arm.com"]],
  ["欧洲大陆", ["www.tudelft.nl", "www.kth.se"]],
];

const REGION_MATCHERS = [
  ["中国香港", /香港|(?:^|[^a-z])(?:hk|hkg|hong\s*kong)(?=[^a-z]|$)/i],
  ["中国台湾", /台湾|台灣|台北|(?:^|[^a-z])(?:tw|tpe|taiwan|taipei)(?=[^a-z]|$)/i],
  ["日本", /日本|东京|東京|大阪|(?:^|[^a-z])(?:jp|jpn|nrt|hnd|kix|tokyo|osaka|japan)(?=[^a-z]|$)/i],
  ["新加坡", /新加坡|狮城|(?:^|[^a-z])(?:sg|sgp|sin|singapore)(?=[^a-z]|$)/i],
  ["韩国", /韩国|韓國|首尔|(?:^|[^a-z])(?:kr|kor|icn|seoul|korea)(?=[^a-z]|$)/i],
  [
    "美国",
    /美国|美國|洛杉矶|圣何塞|西雅图|纽约|达拉斯|(?:^|[^a-z])(?:us|usa|lax|sjc|sea|nyc|ewr|ord|dfw|iad|mia|silicon|los\s*angeles|san\s*jose|seattle|new\s*york|dallas|chicago|america)(?=[^a-z]|$)/i,
  ],
  ["加拿大", /加拿大|多伦多|温哥华|(?:^|[^a-z])(?:ca|can|yyz|yvr|toronto|vancouver|montreal|canada)(?=[^a-z]|$)/i],
  ["英国", /英国|英國|伦敦|(?:^|[^a-z])(?:uk|gb|gbr|lhr|lon|london|britain|england)(?=[^a-z]|$)/i],
  [
    "欧洲大陆",
    /德国|德國|法兰克福|荷兰|荷蘭|阿姆斯特丹|法国|法國|巴黎|瑞典|瑞士|欧洲|歐洲|(?:^|[^a-z])(?:de|fra|nl|ams|fr|cdg|se|arn|ch|zrh|eu|europe|frankfurt|amsterdam|paris|stockholm|zurich|germany|netherlands|france|sweden|finland|poland|italy|spain)(?=[^a-z]|$)/i,
  ],
];

export function normalizeRealityDomain(value) {
  const domain = String(value || "").trim().toLowerCase().replace(/\.$/, "");
  const labels = domain.split(".");
  const labelPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  return domain.length <= 253 && labels.length >= 2 && /[a-z]/.test(labels.at(-1)) &&
    labels.every((label) => labelPattern.test(label)) ? domain : "";
}

export function parseRealityTargetInput(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      const host = normalizeRealityDomain(url.hostname);
      if (!host) return null;
      if (!url.port) return { host, port: null };
      const port = Number(url.port);
      return Number.isInteger(port) && port >= 1 && port <= 65535 ? { host, port } : null;
    } catch {
      return null;
    }
  }
  const match = raw.match(/^([^/:]+)(?::(\d+))?(?:\/.*)?$/);
  if (!match) return null;
  const host = normalizeRealityDomain(match[1]);
  if (!host) return null;
  if (match[2] == null) return { host, port: null };
  const port = Number(match[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, port };
}

export function guessRealityRegion(nodeName) {
  const text = String(nodeName || "").trim();
  if (!text) return "";
  return REGION_MATCHERS.find(([, pattern]) => pattern.test(text))?.[0] || "";
}

export function findRealityDomainRegion(domain) {
  const normalized = normalizeRealityDomain(domain);
  if (!normalized) return "";
  return REALITY_DOMAIN_GROUPS.find(([, domains]) => domains.includes(normalized))?.[0] || "";
}

export function parseRealityCheckOutput(output) {
  const items = [];
  for (const rawLine of String(output || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("NGP_TLS_ITEM=")) continue;
    const parts = line.slice("NGP_TLS_ITEM=".length).split("|");
    if (parts.length < 5) continue;
    const [host, portText, status, alpn, elapsedText, ...rest] = parts;
    const port = Number(portText);
    const elapsedSeconds = Number(elapsedText);
    const hasElapsed =
      (status === "ok" || status === "no_h2") &&
      elapsedText !== "" &&
      Number.isFinite(elapsedSeconds);
    items.push({
      host: normalizeRealityDomain(host) || host,
      port: Number.isInteger(port) ? port : 0,
      status: status || "error",
      ok: status === "ok",
      alpn: alpn || "none",
      elapsedMs: hasElapsed ? Math.round(elapsedSeconds * 1000) : null,
      detail: rest.join("|").trim(),
    });
  }
  return items;
}

export function formatRealityCheckStatus(item) {
  if (!item) return { tone: "idle", short: "未测", text: "" };
  const elapsedMs = item.elapsedMs ?? 0;
  switch (item.status) {
    case "ok":
      return {
        tone: "ok",
        short: `${elapsedMs} ms`,
        text: `证书有效 · TLS 1.3 · HTTP/2 · 建连 ${elapsedMs} ms`,
      };
    case "no_h2":
      return {
        tone: "error",
        short: "无 h2",
        text: `TLS 1.3 证书有效，但未协商到 HTTP/2（${item.alpn || "none"}）`,
      };
    case "cert_invalid":
      return { tone: "error", short: "证书无效", text: "目标证书校验失败" };
    case "tls_failed":
      return { tone: "error", short: "不支持 TLS 1.3", text: "TLS 1.3 握手失败" };
    case "dns_failed":
      return { tone: "error", short: "DNS 失败", text: "节点无法解析该域名" };
    case "timeout":
      return { tone: "error", short: "超时", text: "节点连接目标超时" };
    case "connect_failed":
      return { tone: "error", short: "连不上", text: "节点无法连接到目标端口" };
    default:
      return {
        tone: "error",
        short: "检查失败",
        text: item.detail ? `检查失败：${item.detail}` : "检查失败",
      };
  }
}

export function suggestScanCidrFromIp(ip) {
  const text = String(ip || "").trim();
  const octets = text.split(".");
  if (
    octets.length !== 4 ||
    !octets.every((octet) => /^\d{1,3}$/.test(octet) && Number(octet) >= 0 && Number(octet) <= 255)
  ) {
    return "";
  }
  return `${Number(octets[0])}.${Number(octets[1])}.${Number(octets[2])}.0/24`;
}

export function realityCandidateDomain({ certDomain, origin }) {
  const name = normalizeRealityDomain(origin);
  const cert = String(certDomain || "").trim().toLowerCase();
  if (cert.startsWith("*.")) {
    return name && name.slice(name.indexOf(".") + 1) === normalizeRealityDomain(cert.slice(2)) ? name : "";
  }
  return normalizeRealityDomain(cert) || name;
}

export function setRealityTarget(form, domain, port = form.handshakePort, protocolId = null) {
  const protocol = protocolId ? getProtocol(protocolId) : null;
  const requiresTransportHost = Boolean(protocol?.requiredFields?.includes("transportHost"));
  const supportsTransportHost = !protocol || Boolean(protocol.fields?.includes("transportHost"));
  if (
    supportsTransportHost &&
    ((requiresTransportHost && !form.transportHost) ||
      (form.transportHost && form.transportHost === form.handshakeHost))
  ) {
    form.transportHost = domain;
  }
  form.handshakeHost = domain;
  form.handshakePort = port;
}
