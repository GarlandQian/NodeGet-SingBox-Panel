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

export const REALITY_SNI_STATUS_URL =
  "https://raw.githubusercontent.com/CatEacc/vps-xray-runbook/main/SNI_STATUS.md";
export const REALITY_BUILTIN_UPDATED_AT = "2026-12-11 00:00 UTC+8";

export const REALITY_BUILTIN_CATALOG = {
  source: "builtin",
  updatedAt: REALITY_BUILTIN_UPDATED_AT,
  groups: [
    {
      region: "通用",
      items: [
        { domain: "www.openssl.org", desc: "OpenSSL 加密库官网", cdn: "Direct" },
        { domain: "www.debian.org", desc: "Debian Linux 官网", cdn: "Direct" },
        { domain: "www.postgresql.org", desc: "PostgreSQL 开源数据库", cdn: "Direct" },
        { domain: "archlinux.org", desc: "Arch Linux 官网", cdn: "Direct" },
      ],
    },
    {
      region: "中国香港",
      items: [
        { domain: "lib.hku.hk", desc: "香港大学图书馆", cdn: "Direct" },
        { domain: "www.hkapa.edu", desc: "香港演艺学院", cdn: "Direct" },
        { domain: "mirror.xtom.com.hk", desc: "香港 xTom 开源镜像站", cdn: "Direct" },
        { domain: "mirror.hk.leaseweb.net", desc: "香港 Leaseweb 镜像站", cdn: "Direct" },
      ],
    },
    {
      region: "中国台湾",
      items: [
        { domain: "www.twnic.tw", desc: "台湾网络信息中心", cdn: "Direct" },
        { domain: "www.pccu.edu.tw", desc: "台湾中国文化大学", cdn: "Direct" },
        { domain: "www.ncu.edu.tw", desc: "台湾中央大学", cdn: "Direct" },
      ],
    },
    {
      region: "日本",
      items: [
        { domain: "www.yahoo.co.jp", desc: "日本雅虎门户", cdn: "Direct" },
        { domain: "www.nii.ac.jp", desc: "日本国立信息学研究所", cdn: "Direct" },
        { domain: "www.ynu.ac.jp", desc: "横滨国立大学", cdn: "Direct" },
      ],
    },
    {
      region: "新加坡",
      items: [
        { domain: "mirror.sg.leaseweb.net", desc: "新加坡 Leaseweb 镜像站", cdn: "Direct" },
        { domain: "mirror.freedif.org", desc: "新加坡 FreeDif 镜像站", cdn: "Direct" },
        { domain: "mirror.sg.gs", desc: "新加坡 SG.GS 开源镜像", cdn: "Direct" },
        { domain: "mirror.xtom.sg", desc: "新加坡 xTom 开源镜像", cdn: "Direct" },
      ],
    },
    {
      region: "韩国",
      items: [
        { domain: "www.ruliweb.com", desc: "韩国 Ruliweb 门户", cdn: "Direct" },
        { domain: "ftp.kaist.ac.kr", desc: "韩国 KAIST 开源镜像", cdn: "Direct" },
        { domain: "www.cafe24.com", desc: "韩国 Cafe24 平台", cdn: "Direct" },
      ],
    },
    {
      region: "美国",
      items: [
        { domain: "www.harvard.edu", desc: "哈佛大学官网", cdn: "Direct" },
        { domain: "www.washington.edu", desc: "华盛顿大学官网", cdn: "Direct" },
        { domain: "www.ufl.edu", desc: "佛罗里达大学官网", cdn: "Direct" },
        { domain: "www.virginia.edu", desc: "弗吉尼亚大学官网", cdn: "Direct" },
        { domain: "mirror.xtom.com", desc: "美国 xTom 开源镜像站", cdn: "Direct" },
      ],
    },
    {
      region: "加拿大",
      items: [
        { domain: "www.uwo.ca", desc: "加拿大韦仕敦大学", cdn: "Direct" },
        { domain: "www.torontomu.ca", desc: "多伦多都会大学", cdn: "Direct" },
      ],
    },
    {
      region: "英国",
      items: [
        { domain: "www.st-andrews.ac.uk", desc: "英国圣安德鲁斯大学", cdn: "Direct" },
        { domain: "www.kcl.ac.uk", desc: "伦敦国王学院", cdn: "Direct" },
        { domain: "www.lse.ac.uk", desc: "伦敦政治经济学院", cdn: "Direct" },
        { domain: "www.nottingham.ac.uk", desc: "英国诺丁汉大学", cdn: "Direct" },
      ],
    },
    {
      region: "欧洲大陆",
      items: [
        { domain: "www.hetzner.com", desc: "德国 Hetzner 官网", cdn: "Direct" },
        { domain: "www.heise.de", desc: "德国 Heise 科技媒体", cdn: "Direct" },
        { domain: "www.kth.se", desc: "瑞典皇家理工学院", cdn: "Direct" },
      ],
    },
  ],
};

export const REALITY_DOMAIN_GROUPS = REALITY_BUILTIN_CATALOG.groups.map((group) => [
  group.region,
  group.items.map((item) => item.domain),
]);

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

export function findRealityDomainRegion(domain, groups = REALITY_DOMAIN_GROUPS) {
  const normalized = normalizeRealityDomain(domain);
  if (!normalized || !Array.isArray(groups)) return "";
  for (const group of groups) {
    if (Array.isArray(group)) {
      const [region, domains] = group;
      if (Array.isArray(domains) && domains.includes(normalized)) return region || "";
    } else if (group && Array.isArray(group.items)) {
      if (group.items.some((item) => item?.domain === normalized)) return group.region || "";
    }
  }
  return "";
}

const SNI_HEADING_REGION_MAP = [
  [/(?:Global|通用)/i, "通用"],
  [/(?:\(HK\)|香港)/i, "中国香港"],
  [/(?:\(TW\)|台湾|台灣)/i, "中国台湾"],
  [/(?:\(JP\)|日本)/i, "日本"],
  [/(?:\(SG\)|新加坡)/i, "新加坡"],
  [/(?:\(KR\)|韩国|韓國)/i, "韩国"],
  [/(?:\(US\)|美国|美國)/i, "美国"],
  [/(?:\(CA\)|加拿大)/i, "加拿大"],
  [/(?:\(GB\)|\(UK\)|英国|英國)/i, "英国"],
  [/(?:\(EU\)|欧洲|歐洲)/i, "欧洲大陆"],
];

function mapSniHeadingToRegion(heading) {
  const raw = String(heading || "").trim();
  const matched = SNI_HEADING_REGION_MAP.find(([pattern]) => pattern.test(raw));
  if (matched) return matched[1];
  const cleaned = raw.replace(/\s*[（(][^）)]*[）)]\s*$/, "").trim();
  return cleaned || raw;
}

function stripMarkdownMarkup(value) {
  return String(value || "").replace(/[*`]/g, "").trim();
}

export function parseSniStatusMarkdown(markdown) {
  const text = String(markdown || "");
  const updatedMatch = text.match(/最后巡检时间：\*{0,2}([^*\r\n（(]+)/);
  const updatedAt = updatedMatch ? updatedMatch[1].trim() : "";

  const groupMap = new Map();
  let currentRegion = "";
  let colIndex = { domain: 0, desc: 1, status: 2, cdn: 6 };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith("## ")) {
      currentRegion = mapSniHeadingToRegion(line.slice(3));
      colIndex = { domain: 0, desc: 1, status: 2, cdn: 6 };
      continue;
    }
    if (!currentRegion || !line.startsWith("|")) continue;
    const cells = line
      .split("|")
      .slice(1, -1)
      .map((cell) => cell.trim());
    if (cells.length < 3) continue;
    if (cells.every((cell) => /^:?-{2,}:?$/.test(cell))) continue;

    if (cells.some((cell) => cell === "域名") && cells.some((cell) => cell === "状态")) {
      colIndex = {
        domain: Math.max(0, cells.indexOf("域名")),
        desc: cells.indexOf("说明"),
        status: Math.max(0, cells.indexOf("状态")),
        cdn: cells.indexOf("CDN"),
      };
      continue;
    }

    const domain = normalizeRealityDomain(stripMarkdownMarkup(cells[colIndex.domain]));
    const status = stripMarkdownMarkup(cells[colIndex.status]).toUpperCase();
    if (!domain || status !== "PASS") continue;

    const desc = colIndex.desc >= 0 ? stripMarkdownMarkup(cells[colIndex.desc]) : "";
    const cdn = colIndex.cdn >= 0 ? stripMarkdownMarkup(cells[colIndex.cdn]) || "Direct" : "Direct";

    if (!groupMap.has(currentRegion)) {
      groupMap.set(currentRegion, new Map());
    }
    const itemsMap = groupMap.get(currentRegion);
    if (!itemsMap.has(domain)) {
      itemsMap.set(domain, { domain, desc, cdn });
    }
  }

  const standardOrder = REALITY_BUILTIN_CATALOG.groups.map((group) => group.region);
  const orderedRegions = [
    ...standardOrder.filter((region) => groupMap.has(region)),
    ...[...groupMap.keys()].filter((region) => !standardOrder.includes(region)),
  ];

  const groups = orderedRegions
    .map((region) => ({
      region,
      items: [...groupMap.get(region).values()],
    }))
    .filter((group) => group.items.length > 0);

  const totalCount = groups.reduce((sum, group) => sum + group.items.length, 0);
  if (totalCount < 5) {
    throw new Error("SNI_STATUS.md 格式无法识别或无可用 PASS 域名");
  }

  return {
    source: "remote",
    updatedAt,
    syncedAt: Date.now(),
    groups,
  };
}

export function parseRealityCheckOutput(output) {
  const items = [];
  for (const rawLine of String(output || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("NGP_TLS_ITEM=")) continue;
    const parts = line.slice("NGP_TLS_ITEM=".length).split("|");
    if (parts.length < 5) continue;
    const [host, portText, status, alpn, elapsedText] = parts;
    let detail = "";
    let httpCodeText = "";
    let cdnText = "";
    if (parts.length >= 8) {
      detail = parts.slice(5, -2).join("|").trim();
      httpCodeText = parts[parts.length - 2].trim();
      cdnText = parts[parts.length - 1].trim();
    } else if (parts.length === 7) {
      detail = parts[5].trim();
      httpCodeText = parts[6].trim();
    } else {
      detail = parts.slice(5).join("|").trim();
    }
    const port = Number(portText);
    const elapsedSeconds = Number(elapsedText);
    const hasElapsed =
      (status === "ok" || status === "no_h2") &&
      elapsedText !== "" &&
      Number.isFinite(elapsedSeconds);
    const parsedHttpCode = /^\d{3}$/.test(httpCodeText) ? Number(httpCodeText) : null;
    const httpCode = parsedHttpCode && parsedHttpCode > 0 ? parsedHttpCode : null;
    const cdn = cdnText;
    const isRedirect = httpCode != null && [301, 302, 307, 308].includes(httpCode);
    const hasPublicCdn = Boolean(cdn && cdn !== "Direct");
    const warnings =
      status === "ok"
        ? [
            hasPublicCdn ? `检测到 ${cdn} CDN` : "",
            isRedirect ? `HTTP ${httpCode} 跳转` : "",
          ].filter(Boolean)
        : [];
    items.push({
      host: normalizeRealityDomain(host) || host,
      port: Number.isInteger(port) ? port : 0,
      status: status || "error",
      ok: status === "ok",
      alpn: alpn || "none",
      elapsedMs: hasElapsed ? Math.round(elapsedSeconds * 1000) : null,
      detail,
      httpCode,
      cdn,
      isRedirect,
      hasPublicCdn,
      warnings,
    });
  }
  return items;
}

export function formatRealityCheckStatus(item) {
  if (!item) return { tone: "idle", short: "未测", text: "" };
  const elapsedMs = item.elapsedMs ?? 0;
  switch (item.status) {
    case "ok": {
      const httpCode = Number.isInteger(item.httpCode) && item.httpCode > 0 ? item.httpCode : null;
      const cdn = String(item.cdn || "").trim();
      const isRedirect =
        item.isRedirect === true || (httpCode != null && [301, 302, 307, 308].includes(httpCode));
      const hasPublicCdn = item.hasPublicCdn === true || Boolean(cdn && cdn !== "Direct");
      const warnings = Array.isArray(item.warnings)
        ? item.warnings
        : [
            hasPublicCdn ? `检测到 ${cdn} CDN` : "",
            isRedirect ? `HTTP ${httpCode} 跳转` : "",
          ].filter(Boolean);
      if (warnings.length) {
        return {
          tone: "warning",
          short: `${elapsedMs} ms · ${hasPublicCdn ? cdn : `HTTP ${httpCode}`}`,
          text: `证书有效 · TLS 1.3 · HTTP/2 · 建连 ${elapsedMs} ms（提示：${warnings.join("、")}，建议优先使用无跳转纯源站）`,
        };
      }
      return {
        tone: "ok",
        short: `${elapsedMs} ms`,
        text:
          cdn === "Direct"
            ? `证书有效 · TLS 1.3 · HTTP/2 · 纯源站 · 建连 ${elapsedMs} ms`
            : `证书有效 · TLS 1.3 · HTTP/2 · 建连 ${elapsedMs} ms`,
      };
    }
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
