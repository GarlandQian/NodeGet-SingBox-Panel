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

export function normalizeRealityDomain(value) {
  const domain = String(value || "").trim().toLowerCase().replace(/\.$/, "");
  const labels = domain.split(".");
  const labelPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  return domain.length <= 253 && labels.length >= 2 && /[a-z]/.test(labels.at(-1)) &&
    labels.every((label) => labelPattern.test(label)) ? domain : "";
}

export function realityCandidateDomain({ certDomain, origin }) {
  const name = normalizeRealityDomain(origin);
  const cert = String(certDomain || "").trim().toLowerCase();
  if (cert.startsWith("*.")) {
    return name && name.slice(name.indexOf(".") + 1) === normalizeRealityDomain(cert.slice(2)) ? name : "";
  }
  return normalizeRealityDomain(cert) || name;
}

export function setRealityTarget(form, domain, port = form.handshakePort) {
  if (!form.transportHost || form.transportHost === form.handshakeHost) form.transportHost = domain;
  form.handshakeHost = domain;
  form.handshakePort = port;
}
