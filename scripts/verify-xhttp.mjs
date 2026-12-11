import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, symlinkSync, statSync, realpathSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { emptyInboundForm, buildSingBoxInbound } from "../src/lib/inbound.js";
import { getEntryEngine } from "../src/lib/protocols.js";
import { generateLocalRealityKeypair } from "../src/lib/realityKeypair.js";
import { buildShareUri } from "../src/lib/singbox.js";
import { buildClashYamlExport, buildSingboxOutboundsExport } from "../src/lib/exporters.js";
import {
  buildXrayConfig,
  buildXrayInbound,
  XHTTP_PROTOCOL,
  XHTTP_TLS_PROTOCOL,
  XRAY_BLOCK_TAG,
  XRAY_DIRECT_TAG,
  XRAY_PRIVATE_CIDRS,
  validateXhttpShareUri,
} from "../src/lib/xray.js";
import { buildXrayDeployScript, buildXrayControlScript, buildReadStateScript, buildUninstallScript } from "../src/lib/scripts.js";
import { makeMeta, parseReadStateOutput, parseXrayOutput, parseConfirmedXrayOutput, redactStateOutput } from "../src/lib/state.js";
import {
  describeNextHopUri,
  isManagedNextHopTag,
  makeManagedNextHopTag,
  parseNextHopUri,
  parseXrayNextHopUri,
} from "../src/lib/nextHop.js";
import { buildEngineDeployment, assertPortAvailable } from "../src/lib/deployment.js";
import { readNodeState, deployXrayState } from "../src/lib/nodeget.js";
import { mockExecuteClient } from "./execute-fixture.mjs";

const form = {
  ...emptyInboundForm(), ...generateLocalRealityKeypair(),
  endpointHost: "2001:db8::8", endpointPort: 23456, handshakeHost: "nodeget.example.test", transportHost: "nodeget.example.test",
  uuid: "8099ce00-9d8f-4c7b-bf21-4f7c050082a3", shortId: "714aa95fa4fa765a", path: "/nodeget-test",
};
const entry = { id: "xhttp-test", protocolId: XHTTP_PROTOCOL, tag: `nodeget-${XHTTP_PROTOCOL}-${form.endpointPort}`, form };
assert.equal(getEntryEngine(entry), "xray");
assert.equal(getEntryEngine({ protocolId: "vless-reality" }), "singbox");
assert.throws(() => getEntryEngine({ ...entry, engine: "singbox" }), /不匹配/);
assert.throws(() => buildSingBoxInbound(XHTTP_PROTOCOL, form), /不能写入/);
const inbound = buildXrayInbound(XHTTP_PROTOCOL, form);
assert.equal(inbound.listen, "::");
assert.equal(inbound.port, 23456);
assert.equal(inbound.settings.clients[0].flow, undefined);
assert.equal(inbound.settings.decryption, "none");
assert.deepEqual(inbound.streamSettings.xhttpSettings, { path: form.path, mode: "stream-one", host: form.transportHost });
assert.deepEqual(inbound.streamSettings.sockopt, { tcpKeepAliveIdle: 120, tcpKeepAliveInterval: 20 });
assert.equal(inbound.sniffing, undefined);
assert.equal(inbound.streamSettings.realitySettings.target, "nodeget.example.test:443");
assert.throws(() => buildXrayInbound(XHTTP_PROTOCOL, { ...form, nextHopEnabled: true }), /请填写下一跳节点 URI/);
for (const unsupported of [
  "hy2://secret@192.0.2.1:443",
  "hysteria2://secret@192.0.2.1:443",
  "tuic://8099ce00-9d8f-4c7b-bf21-4f7c050082a3:secret@192.0.2.1:443",
  "anytls://secret@192.0.2.1:443",
]) {
  assert.throws(
    () => buildXrayInbound(XHTTP_PROTOCOL, { ...form, nextHopEnabled: true, nextHopUri: unsupported }),
    /暂不支持/,
  );
  assert.throws(() => describeNextHopUri(unsupported, "xray"), /暂不支持/);
}
assert.throws(() => buildXrayInbound(XHTTP_PROTOCOL, { ...form, shortId: "123" }), /Short ID/);
assert.throws(() => buildXrayInbound(XHTTP_PROTOCOL, { ...form, privateKey: "invalid" }), /私钥/);
assert.throws(() => buildXrayInbound(XHTTP_PROTOCOL, { ...form, endpointPort: 23.5 }), /整数/);
const uri = buildShareUri(XHTTP_PROTOCOL, form, "test");
assert.doesNotThrow(() => validateXhttpShareUri(uri));
const url = new URL(uri);
assert.equal(url.searchParams.get("mode"), "stream-one");
assert.equal(url.searchParams.get("alpn"), "h2");
assert.equal(url.searchParams.get("support-x25519mlkem768"), "true");
assert.equal(url.searchParams.has("flow"), false);
const xhttpExtra = { xmux: { maxConnections: 3, hMaxReusableSecs: "1800-3000" } };
assert.deepEqual(JSON.parse(url.searchParams.get("extra")), xhttpExtra);
for (const extra of [
  null, "not-json", "null", "[]",
  JSON.stringify({ xmux: { maxConnections: 3 } }),
  JSON.stringify({ ...xhttpExtra, downloadSettings: { address: "other.example" } }),
  JSON.stringify({ xmux: { ...xhttpExtra.xmux, maxConcurrency: 16 } }),
]) {
  const invalid = new URL(uri);
  if (extra === null) invalid.searchParams.delete("extra");
  else invalid.searchParams.set("extra", extra);
  assert.throws(() => validateXhttpShareUri(invalid.toString()), /多路复用/);
}
assert.ok(uri.includes("@[2001:db8::8]:23456"));
assert.throws(() => parseNextHopUri(uri));
assert.throws(() => validateXhttpShareUri(uri.replace("stream-one", "auto")));
assert.throws(() => buildSingboxOutboundsExport([entry], "test"), /不支持 XHTTP/);
const yaml = buildClashYamlExport([entry], "test");
assert.match(yaml, /network: xhttp/);
assert.match(yaml, /mode: stream-one/);
assert.match(yaml, /- h2/);
assert.match(yaml, /support-x25519mlkem768: true/);
assert.match(yaml, /reuse-settings:\n\s+max-connections: 3\n\s+h-max-reusable-secs: 1800-3000/);
assert.doesNotMatch(yaml, /download-settings:|smux:|h-max-request-times:/);
assert.doesNotMatch(yaml, /flow:/);

const certForm = { ...form, endpointPort: 2053, shortId: "", privateKey: "", publicKey: "",
  handshakeHost: "cdn.example.test", handshakePort: "", transportHost: "", certPath: "/srv/tls/chain.pem", keyPath: "/srv/tls/key.pem" };
const certEntry = { id: "tls", protocolId: XHTTP_TLS_PROTOCOL, tag: `nodeget-${XHTTP_TLS_PROTOCOL}-2053`, form: certForm };
const certConfig = buildXrayConfig([entry, certEntry]);
const certStream = certConfig.inbounds[1].streamSettings;
assert.equal(certStream.security, "tls");
assert.equal(certStream.realitySettings, undefined);
assert.equal(certStream.xhttpSettings.mode, "packet-up");
assert.deepEqual(certStream.sockopt, {
  tcpKeepAliveIdle: 120,
  tcpKeepAliveInterval: 20,
  trustedXForwardedFor: ["CF-Connecting-IP", "X-Forwarded-For"],
});
assert.deepEqual(certStream.tlsSettings.certificates, [{ certificateFile: certForm.certPath, keyFile: certForm.keyPath }]);
assert.deepEqual(buildXrayConfig([entry], certConfig, [entry, certEntry]).inbounds, [inbound]);
assert.throws(() => buildXrayInbound(XHTTP_TLS_PROTOCOL, { ...certForm, keyPath: "key.pem" }), /绝对路径/);
const certUri = buildShareUri(XHTTP_TLS_PROTOCOL, certForm);
validateXhttpShareUri(certUri);
const certParams = new URL(certUri).searchParams;
assert.equal(certParams.get("host"), certForm.handshakeHost);
assert.equal(certParams.get("security"), "tls");
assert.equal(certParams.get("mode"), "packet-up");
assert.doesNotMatch(certUri, /pbk=|sid=|support-x25519|key.pem|chain.pem/);
assert.throws(() => validateXhttpShareUri(certUri.replace("packet-up", "stream-one")));
assert.throws(() => validateXhttpShareUri(certUri.replace("security=tls", "security=none")));
const certYaml = buildClashYamlExport([certEntry], "test");
assert.match(certYaml, /mode: packet-up/);
assert.match(certYaml, /host: cdn\.example\.test/);
assert.doesNotMatch(certYaml, /reality-opts|skip-cert-verify: true|key.pem|chain.pem/);
assert.throws(() => buildSingboxOutboundsExport([certEntry], "test"), /不支持 XHTTP/);

const config = buildXrayConfig([entry]);
assert.equal(config.outbounds[0].streamSettings.sockopt.domainStrategy, "UseIPv4v6");
const foreign = { tag: "foreign", protocol: "socks", port: 6789 };
const existing = {
  ...config, inbounds: [...config.inbounds, foreign],
  api: { tag: "api" },
  routing: { domainStrategy: "AsIs", rules: [...config.routing.rules, { type: "field", domain: ["full:example.com"], outboundTag: "foreign-out" }] },
  outbounds: [...config.outbounds, { tag: "foreign-out", protocol: "blackhole" }],
};
const untouched = JSON.stringify(existing);
const removed = buildXrayConfig([], existing, [entry]);
assert.deepEqual(removed.inbounds, [foreign]);
assert.deepEqual(removed.api, existing.api);
assert.equal(removed.routing.rules.length, 1);
assert.ok(removed.outbounds.some((outbound) => outbound.tag === "foreign-out"));
assert.equal(JSON.stringify(existing), untouched);
const editedTag = `nodeget-${XHTTP_PROTOCOL}-23457`;
const edited = buildXrayConfig([{ ...entry, tag: editedTag, form: { ...form, endpointPort: 23457 } }], existing, [entry]);
assert.equal(edited.inbounds.length, 2);
assert.equal(edited.inbounds[1].port, 23457);
assert.equal(edited.routing.rules[0].inboundTag[0], editedTag);

const xraySocks = parseXrayNextHopUri("socks5://proxy-user:p%40ss@[2001:db8::20]:1081");
assert.equal(xraySocks.protocol, "socks");
assert.deepEqual(xraySocks.settings, { address: "2001:db8::20", port: 1081, user: "proxy-user", pass: "p@ss" });
assert.equal(xraySocks.streamSettings.sockopt.domainStrategy, "UseIPv4v6");
assert.deepEqual(describeNextHopUri("socks5://proxy-user:p%40ss@[2001:db8::20]:1081", "xray"), {
  type: "socks", label: "SOCKS5", endpoint: "[2001:db8::20]:1081",
});

const xrayHttp = parseXrayNextHopUri("http://u:p%40ss@proxy.example:3128");
assert.equal(xrayHttp.protocol, "http");
assert.equal(xrayHttp.streamSettings.security, undefined);
const xrayHttps = parseXrayNextHopUri("https://proxy.example");
assert.equal(xrayHttps.settings.port, 443);
assert.equal(xrayHttps.streamSettings.security, "tls");
assert.equal(xrayHttps.streamSettings.tlsSettings.serverName, "proxy.example");

const ss2022Pass = "MDEy+MzQvNTY/Nzg@OWFiY2RlZg==";
const ss2022UserInfo = Buffer.from(`2022-blake3-aes-256-gcm:${ss2022Pass}`).toString("base64url");
const xraySs = parseXrayNextHopUri(`ss://${ss2022UserInfo}@203.0.113.20:30001`);
assert.equal(xraySs.protocol, "shadowsocks");
assert.equal(xraySs.settings.method, "2022-blake3-aes-256-gcm");
assert.equal(xraySs.settings.password, ss2022Pass);
const xraySsLegacy = parseXrayNextHopUri(
  `ss://${Buffer.from("aes-128-gcm:legacy@203.0.113.20:8388").toString("base64")}`,
);
assert.equal(xraySsLegacy.settings.method, "aes-128-gcm");

const xrayRealityNextHop = parseXrayNextHopUri(uri);
assert.equal(xrayRealityNextHop.protocol, "vless");
assert.equal(xrayRealityNextHop.streamSettings.network, "xhttp");
assert.equal(xrayRealityNextHop.streamSettings.security, "reality");
assert.equal(xrayRealityNextHop.streamSettings.realitySettings.password, form.publicKey);
assert.equal(xrayRealityNextHop.streamSettings.realitySettings.fingerprint, "chrome");
assert.deepEqual(xrayRealityNextHop.streamSettings.xhttpSettings.extra, { xmux: xhttpExtra.xmux });
assert.deepEqual(describeNextHopUri(uri, "xray"), {
  type: "vless", label: "VLESS (XHTTP)", endpoint: "[2001:db8::8]:23456",
});

const xrayCertNextHop = parseXrayNextHopUri(certUri);
assert.equal(xrayCertNextHop.streamSettings.network, "xhttp");
assert.equal(xrayCertNextHop.streamSettings.security, "tls");
assert.equal(xrayCertNextHop.streamSettings.xhttpSettings.mode, "packet-up");
assert.equal(xrayCertNextHop.streamSettings.tlsSettings.serverName, certForm.handshakeHost);

const visionPqvUri =
  `vless://${form.uuid}@203.0.113.30:443?type=tcp&encryption=none&security=reality` +
  `&pbk=${form.publicKey}&sni=addons.mozilla.org&sid=${form.shortId}&flow=xtls-rprx-vision&pqv=verify123`;
const xrayVisionNextHop = parseXrayNextHopUri(visionPqvUri);
assert.equal(xrayVisionNextHop.streamSettings.network, "raw");
assert.equal(xrayVisionNextHop.settings.flow, "xtls-rprx-vision");
assert.equal(xrayVisionNextHop.streamSettings.realitySettings.fingerprint, "chrome");
assert.equal(xrayVisionNextHop.streamSettings.realitySettings.mldsa65Verify, "verify123");

assert.equal(
  parseXrayNextHopUri(`vless://${form.uuid}@203.0.113.31:443?type=ws&security=tls&sni=ws.example&host=cdn.example&path=%2Fws`).streamSettings.wsSettings.host,
  "cdn.example",
);
assert.equal(
  parseXrayNextHopUri(`vless://${form.uuid}@203.0.113.31:443?type=grpc&security=tls&sni=grpc.example&serviceName=svc`).streamSettings.grpcSettings.serviceName,
  "svc",
);
assert.equal(
  parseXrayNextHopUri(`vless://${form.uuid}@203.0.113.31:443?type=httpupgrade&security=tls&sni=hu.example&path=%2Fhu`).streamSettings.httpupgradeSettings.path,
  "/hu",
);

const validVmessUri = "vmess://" + Buffer.from(JSON.stringify({
  v: "2", add: "203.0.113.40", port: "443", id: form.uuid, aid: 0, net: "ws", host: "vm.example", path: "/vm", tls: "tls", sni: "vm.example",
})).toString("base64");
const xrayVmess = parseXrayNextHopUri(validVmessUri);
assert.equal(xrayVmess.protocol, "vmess");
assert.equal(xrayVmess.streamSettings.network, "ws");
assert.equal(xrayVmess.streamSettings.security, "tls");

const legacyAidVmessUri = "vmess://" + Buffer.from(JSON.stringify({
  v: "2", add: "203.0.113.40", port: "443", id: form.uuid, aid: 16, net: "tcp",
})).toString("base64");
assert.throws(() => parseXrayNextHopUri(legacyAidVmessUri), /Alter ID 需为 0/);
const quicVmessUri = "vmess://" + Buffer.from(JSON.stringify({
  v: "2", add: "203.0.113.40", port: "443", id: form.uuid, aid: 0, net: "quic",
})).toString("base64");
assert.throws(() => parseXrayNextHopUri(quicVmessUri), /暂不支持 QUIC/);

const xrayTrojan = parseXrayNextHopUri("trojan://pass%40word@203.0.113.41:443?type=grpc&serviceName=tj&sni=tj.example");
assert.equal(xrayTrojan.protocol, "trojan");
assert.equal(xrayTrojan.settings.password, "pass@word");
assert.equal(xrayTrojan.streamSettings.grpcSettings.serviceName, "tj");

assert.throws(() => parseXrayNextHopUri(`vless://${form.uuid}@203.0.113.31:443?type=http&security=tls`), /暂不支持 HTTP\/2/);
assert.throws(() => parseXrayNextHopUri(`vless://${form.uuid}@203.0.113.31:443?type=xhttp&flow=xtls-rprx-vision&security=none`), /不支持 flow/);
assert.throws(() => parseXrayNextHopUri(`vless://${form.uuid}@203.0.113.31:443?type=xhttp&extra=not-json`), /JSON 对象/);
assert.throws(() => parseXrayNextHopUri(`vless://${form.uuid}@203.0.113.31:443?type=xhttp&extra=%5B%5D`), /JSON 对象/);
assert.throws(() => parseXrayNextHopUri(`vless://${form.uuid}@203.0.113.31:443?type=tcp&security=reality&pbk=${form.publicKey}&sid=123`), /Short ID/);

const guardedEntry = {
  ...entry,
  form: { ...form, abuseGuard: true },
};
const nextHopXhttpEntry = {
  id: "xhttp-next-hop",
  protocolId: XHTTP_TLS_PROTOCOL,
  tag: `nodeget-${XHTTP_TLS_PROTOCOL}-2053`,
  form: { ...certForm, nextHopEnabled: true, nextHopUri: uri, abuseGuard: false },
};
const combinedXray = buildXrayConfig([guardedEntry, nextHopXhttpEntry], existing, [entry]);
assert.deepEqual(combinedXray.inbounds[1].sniffing, {
  enabled: true, destOverride: ["http", "tls", "quic", "fakedns"], routeOnly: true,
});
assert.equal(combinedXray.inbounds[2].sniffing, undefined);
const nextHopTag = makeManagedNextHopTag(nextHopXhttpEntry.tag);
assert.ok(isManagedNextHopTag(nextHopTag));
assert.deepEqual(
  combinedXray.outbounds.map((item) => item.tag),
  ["foreign-out", XRAY_DIRECT_TAG, nextHopTag, XRAY_BLOCK_TAG],
);
assert.equal(combinedXray.routing.rules.length, 6);
assert.deepEqual(combinedXray.routing.rules.slice(0, 3), [
  { type: "field", inboundTag: [guardedEntry.tag], protocol: ["bittorrent"], outboundTag: XRAY_BLOCK_TAG },
  { type: "field", inboundTag: [guardedEntry.tag], port: "25", outboundTag: XRAY_BLOCK_TAG },
  { type: "field", inboundTag: [guardedEntry.tag], ip: [...XRAY_PRIVATE_CIDRS], outboundTag: XRAY_BLOCK_TAG },
]);
assert.equal(combinedXray.routing.rules[2].ip.some((item) => item.startsWith("geoip:")), false);
assert.deepEqual(combinedXray.routing.rules[3], {
  type: "field", inboundTag: [nextHopXhttpEntry.tag], outboundTag: nextHopTag,
});
assert.deepEqual(combinedXray.routing.rules[4], {
  type: "field", inboundTag: [guardedEntry.tag], outboundTag: XRAY_DIRECT_TAG,
});
assert.equal(combinedXray.routing.rules[5].outboundTag, "foreign-out");

const cleanedXray = buildXrayConfig(
  [{ ...entry, form: { ...form, nextHopEnabled: false, abuseGuard: false } }],
  combinedXray,
  [guardedEntry, nextHopXhttpEntry],
);
assert.deepEqual(cleanedXray.outbounds.map((item) => item.tag), ["foreign-out", XRAY_DIRECT_TAG]);
assert.deepEqual(cleanedXray.routing.rules, [
  { type: "field", inboundTag: [entry.tag], outboundTag: XRAY_DIRECT_TAG },
  { type: "field", domain: ["full:example.com"], outboundTag: "foreign-out" },
]);

const stateOutput = [
  "NGP_XRAY_VERSION=26.10.21", "NGP_XRAY_SERVICE_ACTIVE=active", "NGP_XRAY_SERVICE_ENABLED=enabled",
  `NGP_XRAY_CONFIG_SHA256=${"a".repeat(64)}`, `NGP_XRAY_META_SHA256=${"b".repeat(64)}`,
  "NGP_XRAY_CONFIG_BEGIN", JSON.stringify(existing), "NGP_XRAY_CONFIG_END",
  "NGP_XRAY_META_BEGIN", JSON.stringify(makeMeta([entry])), "NGP_XRAY_META_END",
].join("\n");
const state = parseReadStateOutput(stateOutput);
assert.equal(state.xray.meta.inbounds[0].engine, "xray");
assert.deepEqual(state.xray.foreignInbounds, [foreign]);
assert.equal(state.xray.serviceActive, "active");
assert.ok(!redactStateOutput(stateOutput).includes(form.privateKey));
assert.ok(!redactStateOutput(`${stateOutput}\nNGP_XRAY_CONFIG_CHECK_BEGIN\ninvalid privateKey: ${form.privateKey}\nNGP_XRAY_CONFIG_CHECK_END`).includes(form.privateKey));
assert.equal(state.meta.inbounds.length, 0);
assert.equal(parseReadStateOutput(stateOutput.replace(JSON.stringify(existing), "[]")).xray.configParseError, true);
assert.equal(parseReadStateOutput(stateOutput.replace(JSON.stringify(makeMeta([entry])), "{}")).xray.metaParseError, true);
assert.throws(() => parseReadStateOutput(stateOutput.replace('"engine":"xray"', '"engine":"singbox"')), /不匹配/);
assert.deepEqual(parseXrayOutput("NGP_XRAY_VERSION=26.10.21\nNGP_SERVICE_ACTIVE=active").version, "26.10.21");
assert.doesNotMatch(buildUninstallScript().split("ngp_root rm -f /etc/nodeget-singbox-panel")[1] || "", /rm -rf \/etc\/nodeget-singbox-panel/);

for (const script of [
  buildXrayDeployScript({ config, meta: makeMeta([entry]), configSha256: "absent", metaSha256: "absent" }),
  buildXrayDeployScript({ upgrade: true, configSha256: "a".repeat(64), metaSha256: "b".repeat(64) }),
  buildXrayControlScript("restart"), buildReadStateScript(),
]) {
  const syntax = spawnSync("sh", ["-n"], { input: script, encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr);
}
assert.throws(() => buildXrayDeployScript({ config, meta: makeMeta([entry]) }), /先读取/);
assert.throws(() => buildXrayControlScript("invalid"));
const fakeStateClient = (success, output) => mockExecuteClient(output, { success, errorMessage: success ? null : "exit status 1" });
await assert.rejects(readNodeState(fakeStateClient(true, stateOutput), "test", "test", { pollIntervalMs: 0, timeoutMs: 100 }), /状态读回不完整/);
const readBack = await readNodeState(fakeStateClient(true, `${stateOutput}\nNGP_XRAY_STATE_COMPLETE=1`), "test", "test", { pollIntervalMs: 0, timeoutMs: 100 });
assert.equal(readBack.xray.meta.inbounds[0].form.privateKey, form.privateKey);
await assert.rejects(readNodeState(fakeStateClient(false, `${stateOutput}\nNGP_ERROR=xray_operation_locked`), "test", "test", { pollIntervalMs: 0, timeoutMs: 100 }), (error) => {
  assert.ok(!error.message.includes(form.privateKey));
  assert.ok(error.message.includes("xray_operation_locked"));
  return true;
});

const singboxEntry = { id: "singbox-test", protocolId: "socks", tag: "nodeget-socks-1088", form: { ...emptyInboundForm(), endpointPort: 1088 } };
const singboxForeign = { type: "mixed", tag: "foreign-singbox", listen_port: 9999 };
const mixedState = { ...state,
  config: { inbounds: [singboxForeign], outbounds: [{ type: "direct", tag: "user-direct" }], route: { final: "user-direct" } },
  meta: makeMeta([singboxEntry]), foreignInbounds: [singboxForeign],
};
const mixedBefore = JSON.stringify(mixedState);
const singboxPayload = buildEngineDeployment("singbox", [singboxEntry, entry], mixedState);
assert.deepEqual(singboxPayload.meta.inbounds.map((row) => row.id), [singboxEntry.id]);
assert.deepEqual(singboxPayload.config.inbounds.map((row) => row.tag), [singboxForeign.tag, singboxEntry.tag]);
assert.deepEqual(singboxPayload.config.outbounds, mixedState.config.outbounds);
assert.equal(singboxPayload.config.route.final, "user-direct");
const xrayPayload = buildEngineDeployment("xray", [singboxEntry, entry], mixedState);
assert.deepEqual(xrayPayload.meta.inbounds.map((row) => row.id), [entry.id]);
assert.equal(xrayPayload.config.inbounds.length, 2);
assert.equal(xrayPayload.configSha256, "a".repeat(64));
assert.equal(buildEngineDeployment("singbox", [entry], mixedState).meta.inbounds.length, 0);
assert.equal(buildEngineDeployment("xray", [singboxEntry], mixedState).meta.inbounds.length, 0);
assert.equal(JSON.stringify(mixedState), mixedBefore);
assert.throws(() => assertPortAvailable({ entries: [singboxEntry, entry], port: form.endpointPort }), /已被入站/);
assert.doesNotThrow(() => assertPortAvailable({ entries: [entry], port: form.endpointPort, ignoreId: entry.id }));
assert.throws(() => assertPortAvailable({ entries: [], foreign: [{ port: "10000-10010,20000" }], port: 10005 }), /非面板/);
assert.throws(() => assertPortAvailable({ entries: [], foreign: [{ listen_port: 20000 }], port: 20000 }), /非面板/);

// Exercise the real transaction body in isolated temp paths with fake services/binaries.
const taskDir = mkdtempSync(join(tmpdir(), "nodeget-xhttp-verify-"));
const sha = (file) => existsSync(file) ? createHash("sha256").update(readFileSync(file)).digest("hex") : "absent";
const fakeBinary = (version) => `#!/bin/sh\nif [ "$1" = version ]; then printf 'Xray ${version} (Xray, Penetrates Everything.)\\nA unified platform for anti-censorship.\\n'; exit; fi\ncase "$4" in *.json) ;; *) echo 'Failed to get format'; exit 23;; esac\nnode -e 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))' "$4" || exit 23\nif grep -q 'invalid-nodeget-test' "$4"; then exit 1; fi\nexit 0\n`;
try {
  const root = join(taskDir, "config");
  const bin = join(taskDir, "bin", "xray");
  const cfg = join(root, "config.json");
  const meta = join(root, "nodeget.json");
  const active = join(taskDir, "active");
  const failRestart = join(taskDir, "fail-restart");
  const newBin = join(taskDir, "new-xray");
  const unitFile = join(taskDir, "nodeget-xray.service");
  const initFile = join(taskDir, "nodeget-xray.init");
  if (process.env.NGP_TEST_XRAY_BIN) cpSync(realpathSync(process.env.NGP_TEST_XRAY_BIN), newBin);
  else writeFileSync(newBin, fakeBinary("26.10.21"), { mode: 0o700 });
  const helpers = `
ngp_root() { "$@"; }
ngp_error() { echo "NGP_ERROR=$1"; exit 1; }
ngp_require_command() { :; }
sha256sum() { shasum -a 256 "$@"; }
ngp_base64_decode() { base64 -d; }
ngp_service_active() { if [ -f '${active}' ]; then echo active; else echo inactive; fi; }
ngp_service_enabled() { echo enabled; }
ngp_service_manager() { echo systemd; }
ngp_service_reload() { :; }
systemctl() {
  if [ "$1" = cat ] && [ -f '${unitFile}' ]; then
    printf '# %s\n' '${unitFile}'
    cat '${unitFile}'
    printf '\n# tail-padding\n'
    return 0
  fi
  return 1
}
ngp_service_enable() { :; }
ngp_service_disable() { :; }
ngp_service_start() { touch '${active}'; }
ngp_service_stop() { rm -f '${active}'; }
journalctl() { :; }
ngp_service_restart() {
  if [ -f '${failRestart}' ]; then rm -f '${failRestart}'; return 1; fi
  touch '${active}'
}
ngp_write_root_file() { mkdir -p "$(dirname "$2")"; cp "$1" "$2"; chmod "$3" "$2"; }
`;
  const isolate = (script) => script
    .replaceAll("/etc/nodeget-singbox-panel/xray", root)
    .replaceAll("/etc/nodeget-singbox-panel", taskDir)
    .replaceAll("/usr/local/lib/nodeget-singbox-panel/xray", bin)
    .replaceAll("/usr/local/lib/nodeget-singbox-panel", join(taskDir, "bin"))
    .replaceAll("/etc/systemd/system/nodeget-xray.service", unitFile)
    .replaceAll("/etc/init.d/nodeget-xray", initFile);
  const executeIsolated = (script, manager = null) => {
    const serviceHelpers = manager ? helpers.replace("ngp_service_manager() { echo systemd; }", `ngp_service_manager() { echo ${manager}; }`) : helpers;
    return spawnSync("sh", ["-c", `set -eu\n(set -o pipefail) 2>/dev/null && set -o pipefail || true\n${serviceHelpers}\n${isolate(script)}`], { encoding: "utf8" });
  };
  const prepareDeploy = (script, { downloadFailure = false, manager = null, legacyStage = false, invalidJson = false } = {}) => {
    let isolated = script.slice(script.indexOf("export NGP_XRAY_RELEASE="))
      .replace("ngp_require_command sha256sum coreutils\nngp_xray_prepare", `
ngp_xray_download() { ${downloadFailure ? "ngp_error xray_release_checksum_mismatch" : `cp '${newBin}' "$xray_work/xray"`}; }
${manager ? "" : "ngp_xray_ensure_service() { :; }"}
ngp_require_command sha256sum coreutils
ngp_xray_prepare`);
    if (legacyStage) isolated = isolated.replaceAll("config.stage.json", "config.stage");
    if (invalidJson) isolated = isolated.replace(/export NGP_CONFIG_B64='[^']*'/, `export NGP_CONFIG_B64='${Buffer.from("{").toString("base64")}'`);
    return isolated;
  };
  const run = (payload, settings = {}) => {
    const script = buildXrayDeployScript({ config, meta: makeMeta([entry]), configSha256: sha(cfg), metaSha256: sha(meta), ...payload });
    return executeIsolated(prepareDeploy(script, settings), settings.manager);
  };
  const rpcDeploy = async (payload, settings = {}) => {
    let result;
    const client = {
      async rpc(method, params) {
        if (method === "task_create_task") {
          const execute = params.task_type.execute;
          const args = execute.args.slice();
          args[args.length - 1] = `set -eu\n${helpers}\n${isolate(prepareDeploy(args[args.length - 1], settings))}`;
          result = spawnSync(execute.cmd, args, { encoding: "utf8" });
          return { id: 202 };
        }
        if (method === "task_query") {
          // Reproduce NodeGet's transport success even when the real child shell fails.
          return [{ success: true, error_message: null, task_event_result: {
            execute: `${result.stdout}${result.stderr}\n[Process exited with code ${result.status}]`,
          } }];
        }
        throw new Error(`unexpected RPC method: ${method}`);
      },
    };
    return deployXrayState(client, "fixture-token", "fixture-node", {
      config, meta: makeMeta([entry]), configSha256: sha(cfg), metaSha256: sha(meta), ...payload,
    }, { pollIntervalMs: 0, timeoutMs: 100 });
  };
  const initial = await rpcDeploy({});
  assert.equal(initial.serviceActive, "active");
  assert.deepEqual(JSON.parse(readFileSync(cfg, "utf8")), config);
  assert.ok(existsSync(bin));
  assert.equal(statSync(cfg).mode & 0o777, 0o600);
  assert.equal(statSync(meta).mode & 0o777, 0o600);
  assert.equal(existsSync(join(root, ".lock")), false);
  const confirmed = parseConfirmedXrayOutput(initial.rawOutput, "deploy");
  assert.equal(confirmed.configSha256, sha(cfg));
  assert.equal(confirmed.metaSha256, sha(meta));
  const before = [readFileSync(cfg, "utf8"), readFileSync(meta, "utf8"), readFileSync(bin, "utf8")];
  const assertPreserved = () => {
    assert.deepEqual([readFileSync(cfg, "utf8"), readFileSync(meta, "utf8"), readFileSync(bin, "utf8")], before);
    for (const path of [join(root, ".lock"), join(root, "config.stage.json"), join(root, "config.stage"), `${bin}.stage`, join(root, "meta.stage")]) {
      assert.equal(existsSync(path), false, `temporary path was not cleaned: ${path}`);
    }
  };
  const legacy = run({}, { legacyStage: true });
  assert.notEqual(legacy.status, 0);
  assert.match(legacy.stdout + legacy.stderr, /Failed to get format/);
  assertPreserved();
  const badJson = run({}, { invalidJson: true });
  assert.notEqual(badJson.status, 0);
  assert.match(badJson.stdout, /xray_config_rejected/);
  assertPreserved();
  const stale = run({ configSha256: "0".repeat(64) });
  assert.notEqual(stale.status, 0);
  assert.match(stale.stdout, /xray_config_changed_since_read/);
  mkdirSync(join(root, ".lock"));
  const locked = run({});
  assert.notEqual(locked.status, 0);
  assert.match(locked.stdout, /xray_operation_locked/);
  assert.ok(existsSync(join(root, ".lock")));
  rmSync(join(root, ".lock"), { recursive: true });
  const failedDownload = run({ upgrade: true }, { downloadFailure: true });
  assert.notEqual(failedDownload.status, 0);
  assert.match(failedDownload.stdout, /checksum_mismatch/);
  const invalid = run({ config: { ...config, inbounds: [{ ...config.inbounds[0], protocol: "invalid-nodeget-test" }] } });
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stdout, /xray_config_rejected/);
  assertPreserved();
  const stageVictim = join(taskDir, "stage-victim");
  writeFileSync(stageVictim, "unchanged");
  symlinkSync(stageVictim, join(root, "config.stage.json"));
  const badStage = run({});
  assert.notEqual(badStage.status, 0);
  assert.match(badStage.stdout, /xray_symlink_refused/);
  assert.equal(readFileSync(stageVictim, "utf8"), "unchanged");
  rmSync(join(root, "config.stage.json"));
  writeFileSync(failRestart, "1");
  const rollback = run({ config: { ...config, log: { loglevel: "info" } } });
  assert.notEqual(rollback.status, 0);
  assert.match(rollback.stdout, /xray_restart_failed_rolled_back/);
  assert.deepEqual([readFileSync(cfg, "utf8"), readFileSync(meta, "utf8"), readFileSync(bin, "utf8")], before);
  assert.ok(existsSync(active));
  assert.equal(existsSync(join(root, ".lock")), false);
  const victim = join(taskDir, "unrelated-file");
  writeFileSync(victim, "do-not-overwrite");
  rmSync(`${cfg}.bak`);
  symlinkSync(victim, `${cfg}.bak`);
  const symlinkedBackup = run({});
  assert.notEqual(symlinkedBackup.status, 0);
  assert.match(symlinkedBackup.stdout, /xray_symlink_refused/);
  assert.equal(readFileSync(victim, "utf8"), "do-not-overwrite");
  rmSync(`${cfg}.bak`);
  const updated = await rpcDeploy({ upgrade: true });
  assert.equal(updated.serviceActive, "active");
  writeFileSync(unitFile, "foreign-service");
  const foreignService = run({}, { manager: "systemd" });
  assert.notEqual(foreignService.status, 0);
  assert.match(foreignService.stdout, /xray_service_not_owned/);
  assert.equal(readFileSync(unitFile, "utf8"), "foreign-service");
  rmSync(unitFile);
  symlinkSync(victim, unitFile);
  const symlinkService = run({}, { manager: "systemd" });
  assert.notEqual(symlinkService.status, 0);
  assert.equal(readFileSync(victim, "utf8"), "do-not-overwrite");
  rmSync(unitFile);
  const systemdDeploy = run({}, { manager: "systemd" });
  assert.equal(systemdDeploy.status, 0, systemdDeploy.stdout + systemdDeploy.stderr);
  assert.ok(readFileSync(unitFile, "utf8").includes(`ExecStart=${bin} run -config ${cfg}`));
  assert.ok(!readFileSync(unitFile, "utf8").includes("sing-box"));
  const systemdRedeploy = run({}, { manager: "systemd" });
  assert.equal(systemdRedeploy.status, 0, systemdRedeploy.stdout + systemdRedeploy.stderr);
  const openrcDeploy = run({}, { manager: "openrc" });
  assert.equal(openrcDeploy.status, 0, openrcDeploy.stdout + openrcDeploy.stderr);
  const initSyntax = spawnSync("sh", ["-n", initFile], { encoding: "utf8" });
  assert.equal(initSyntax.status, 0, initSyntax.stderr);
  assert.equal(statSync(initFile).mode & 0o777, 0o755);
  assert.ok(readFileSync(initFile, "utf8").includes(`command="${bin}"`));
  const openrcRedeploy = run({}, { manager: "openrc" });
  assert.equal(openrcRedeploy.status, 0, openrcRedeploy.stdout + openrcRedeploy.stderr);
  const control = (action) => {
    const script = buildXrayControlScript(action);
    return executeIsolated(script.slice(script.indexOf("export NGP_ACTION=")));
  };
  for (const action of ["stop", "start", "restart"]) {
    const result = control(action);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(parseConfirmedXrayOutput(result.stdout, `control-${action}`).serviceActive, action === "stop" ? "inactive" : "active");
  }
  rmSync(active);
  const inactiveUpgrade = await rpcDeploy({ upgrade: true });
  assert.equal(inactiveUpgrade.serviceActive, "inactive");
  assert.equal(existsSync(active), false);
  await assert.rejects(rpcDeploy({}, { legacyStage: true }), /xray_config_rejected/);
  assertPreserved();
  const editedConfig = { ...config, log: { loglevel: "error" } };
  const edit = await rpcDeploy({ config: editedConfig });
  const readScript = buildReadStateScript();
  const read = executeIsolated(readScript.slice(readScript.indexOf("XRAY_ROOT=")));
  assert.equal(read.status, 0, read.stderr);
  const readState = parseReadStateOutput(read.stdout);
  assert.deepEqual(readState.xray.config, editedConfig);
  assert.equal(readState.xray.configSha256, edit.configSha256);
  assert.equal(readState.xray.meta.inbounds[0].form.privateKey, form.privateKey);
  const deletion = await rpcDeploy({ config: buildXrayConfig([], editedConfig, [entry]), meta: makeMeta([]) });
  assert.equal(deletion.serviceActive, "active");
  assert.equal(JSON.parse(readFileSync(cfg, "utf8")).inbounds.length, 0);
  assert.equal(JSON.parse(readFileSync(meta, "utf8")).inbounds.length, 0);
} finally {
  rmSync(taskDir, { recursive: true, force: true });
}
console.log(`verified XHTTP production staging, lifecycle, isolation and rollback (${process.env.NGP_TEST_XRAY_BIN ? "real Xray" : "simulated kernel"})`);
