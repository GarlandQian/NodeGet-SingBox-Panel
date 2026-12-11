import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import net from "node:net";
import { compileScript, compileTemplate, parse } from "vue/compiler-sfc";
import { frameExecuteOutput } from "./execute-fixture.mjs";
import { createPrivateKey, createPublicKey } from "node:crypto";
import {
  buildManagedSingBoxAbuseRules,
  buildSingBoxConfig,
  buildSingBoxInbound,
  emptyInboundForm,
  isManagedSingBoxAbuseRule,
  validateMasqueradeUrl,
} from "../src/lib/inbound.js";
import { buildEngineDeployment } from "../src/lib/deployment.js";
import {
  buildClashYamlExport,
  buildSingboxOutboundsExport,
} from "../src/lib/exporters.js";
import { migrateSingBoxConfigFor114 } from "../src/lib/configMigration.js";
import { PROTOCOLS } from "../src/lib/protocols.js";
import { generateLocalRealityKeypair } from "../src/lib/realityKeypair.js";
import {
  checkRealityDomain,
  checkRealityDomains,
  fetchRealitySniStatusFromNode,
  readNodeIpAddresses,
  runExecuteTask,
} from "../src/lib/nodeget.js";
import {
  REALITY_BUILTIN_CATALOG,
  REALITY_DOMAIN_GROUPS,
  findRealityDomainRegion,
  formatRealityCheckStatus,
  guessRealityRegion,
  normalizeRealityDomain,
  parseRealityCheckOutput,
  parseRealityTargetInput,
  parseSniStatusMarkdown,
  realityCandidateDomain,
  setRealityTarget,
  suggestScanCidrFromIp,
} from "../src/lib/realityTools.js";
import {
  buildControlScript,
  buildRealityScanScript,
  buildUpgradeScript,
} from "../src/lib/scripts.js";
import {
  buildShareUri,
  formatHostPort,
  shadowsocksPasswordBytes,
} from "../src/lib/singbox.js";
import { parseReadStateOutput, parseUpgradeOutput } from "../src/lib/state.js";
import {
  buildManagedNextHops,
  describeNextHopUri,
  isManagedNextHopTag,
  parseNextHopUri,
} from "../src/lib/nextHop.js";

function decodeBase64Url(value) {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  return Buffer.from(normalized + "=".repeat((4 - normalized.length % 4) % 4), "base64");
}

function makeForm(protocol, index = 0) {
  const pair = generateLocalRealityKeypair();
  return {
    ...emptyInboundForm(),
    endpointHost: "203.0.113.10",
    endpointPort: 20000 + index,
    handshakeHost: "www.example.com",
    handshakePort: 443,
    transportHost: "www.example.com",
    path: "/nodeget",
    serviceName: "nodeget-grpc",
    uuid: "8099ce00-9d8f-4c7b-bf21-4f7c050082a3",
    shortId: "714aa95fa4fa765a",
    privateKey: pair.privateKey,
    publicKey: pair.publicKey,
    password: "MDEyMzQ1Njc4OWFiY2RlZg==",
    username: "nodeget",
    portJumpRange: protocol.id === "hysteria2" ? "30000-30100" : "",
  };
}

function mockTaskClient(taskEventResult) {
  const calls = [];
  return {
    calls,
    async rpc(method, params) {
      calls.push({ method, params });
      if (method === "task_create_task") return { id: 42 };
      if (method === "task_query") {
        const result = { ...taskEventResult };
        if (typeof result.execute === "string") {
          result.execute = frameExecuteOutput(calls.find((call) => call.method === "task_create_task").params.task_type.execute, result.execute);
        }
        return [{ success: true, task_event_result: result }];
      }
      throw new Error(`unexpected RPC method: ${method}`);
    },
  };
}

for (let index = 0; index < 512; index += 1) {
  const blankForm = emptyInboundForm();
  assert.ok(blankForm.endpointPort >= 10000 && blankForm.endpointPort <= 65500);
  assert.equal(Number.isInteger(blankForm.endpointPort), true);
  assert.equal(blankForm.handshakeHost, "");
  assert.equal(blankForm.transportHost, "");
}

assert.equal(REALITY_BUILTIN_CATALOG.groups.length, 10);
assert.equal(REALITY_DOMAIN_GROUPS.length, 10);
assert.equal(
  REALITY_DOMAIN_GROUPS.reduce((sum, [, domains]) => sum + domains.length, 0),
  35,
);
for (const [, domains] of REALITY_DOMAIN_GROUPS) {
  for (const domain of domains) assert.equal(normalizeRealityDomain(domain), domain);
}
assert.equal(realityCandidateDomain({ certDomain: "*.example.test", origin: "www.example.test" }), "www.example.test");
assert.equal(realityCandidateDomain({ certDomain: "*.example.test", origin: "192.0.2.1" }), "");

const sampleSniMarkdown = [
  "# REALITY 9 大地区纯源站 (Direct) 优选 SNI 每日健康巡检看板",
  "> 最后巡检时间：**2026-12-11 00:00 UTC+8**（由 GitHub Actions 每日定时自动探测）",
  "## 全球通用兜底池 (Global)",
  "| 域名 | 说明 | 状态 | TLS | ALPN | HTTP | CDN | 握手延迟 | 备注 |",
  "| :--- | :--- | :---: | :---: | :---: | :---: | :---: | ---: | :--- |",
  "| `www.openssl.org` | OpenSSL 加密库官网 | **PASS** | TLSv1.3 | h2 | 200 | Direct | 105 ms | OK |",
  "| `www.debian.org` | Debian Linux 官网 | **PASS** | TLSv1.3 | h2 | 200 | Direct | 554 ms | OK |",
  "| `warn.example.test` | 异常站点 | **WARN** | TLSv1.2 | http/1.1 | 301 | CF | 100 ms | Redirect |",
  "## 香港 (HK)",
  "| 域名 | 说明 | 状态 | TLS | ALPN | HTTP | CDN | 握手延迟 | 备注 |",
  "| :--- | :--- | :---: | :---: | :---: | :---: | :---: | ---: | :--- |",
  "| `lib.hku.hk` | 香港大学图书馆 | **PASS** | TLSv1.3 | h2 | 200 | Direct | 1085 ms | OK |",
  "| `mirror.xtom.com.hk` | 香港 xTom 开源镜像站 | **PASS** | TLSv1.3 | h2 | 200 | Direct | 488 ms | OK |",
  "## 日本 (JP)",
  "| 域名 | 说明 | 状态 | TLS | ALPN | HTTP | CDN | 握手延迟 | 备注 |",
  "| :--- | :--- | :---: | :---: | :---: | :---: | :---: | ---: | :--- |",
  "| `www.yahoo.co.jp` | 日本雅虎门户 | **PASS** | TLSv1.3 | h2 | 200 | Direct | 871 ms | OK |",
].join("\n");
const parsedCatalog = parseSniStatusMarkdown(sampleSniMarkdown);
assert.equal(parsedCatalog.source, "remote");
assert.equal(parsedCatalog.updatedAt, "2026-12-11 00:00 UTC+8");
assert.deepEqual(
  parsedCatalog.groups.map((group) => [group.region, group.items.map((item) => item.domain)]),
  [
    ["通用", ["www.openssl.org", "www.debian.org"]],
    ["中国香港", ["lib.hku.hk", "mirror.xtom.com.hk"]],
    ["日本", ["www.yahoo.co.jp"]],
  ],
);
assert.equal(parsedCatalog.groups[0].items[0].desc, "OpenSSL 加密库官网");
assert.equal(parsedCatalog.groups[0].items[0].cdn, "Direct");
assert.equal(findRealityDomainRegion("mirror.xtom.com.hk", parsedCatalog.groups), "中国香港");
assert.throws(() => parseSniStatusMarkdown("# empty"), /无法识别/);

assert.deepEqual(parseRealityTargetInput("https://www.hku.hk/index.html"), { host: "www.hku.hk", port: null });
assert.deepEqual(parseRealityTargetInput("https://www.hku.hk:8443/path"), { host: "www.hku.hk", port: 8443 });
assert.deepEqual(parseRealityTargetInput("WWW.HKU.HK:8443"), { host: "www.hku.hk", port: 8443 });
assert.deepEqual(parseRealityTargetInput("www.hku.hk."), { host: "www.hku.hk", port: null });
assert.equal(parseRealityTargetInput("192.0.2.1"), null);
assert.equal(parseRealityTargetInput("www.hku.hk:99999"), null);
assert.equal(parseRealityTargetInput(""), null);

assert.equal(guessRealityRegion("HK-CN2-01"), "中国香港");
assert.equal(guessRealityRegion("Tokyo-JP-1"), "日本");
assert.equal(guessRealityRegion("新加坡狮城"), "新加坡");
assert.equal(guessRealityRegion("de-fra-02"), "欧洲大陆");
assert.equal(guessRealityRegion("uk-lon-1"), "英国");
assert.equal(guessRealityRegion("us-lax-01"), "美国");
assert.equal(guessRealityRegion("tw-tpe"), "中国台湾");
assert.equal(guessRealityRegion("kr-icn"), "韩国");
assert.equal(guessRealityRegion("ca-yvr"), "加拿大");
assert.equal(guessRealityRegion("canary-01"), "");
assert.equal(guessRealityRegion("russia-node"), "");

assert.equal(findRealityDomainRegion("WWW.YAHOO.CO.JP."), "日本");
assert.equal(findRealityDomainRegion("lib.hku.hk", REALITY_BUILTIN_CATALOG.groups), "中国香港");
assert.equal(findRealityDomainRegion("unknown.example"), "");

assert.equal(suggestScanCidrFromIp("198.51.100.8"), "198.51.100.0/24");
assert.equal(suggestScanCidrFromIp("2001:db8::8"), "");
assert.equal(suggestScanCidrFromIp("invalid"), "");

const targetFormPlain = { endpointHost: "192.0.2.9", handshakeHost: "old.example.test", transportHost: "old.example.test" };
setRealityTarget(targetFormPlain, "new.example.test", 8443, "vless-reality");
assert.deepEqual(targetFormPlain, { endpointHost: "192.0.2.9", handshakeHost: "new.example.test", handshakePort: 8443, transportHost: "old.example.test" });

const targetFormXhttp = { endpointHost: "192.0.2.9", handshakeHost: "", transportHost: "" };
setRealityTarget(targetFormXhttp, "new.example.test", 443, "vless-xhttp-reality");
assert.equal(targetFormXhttp.transportHost, "");
targetFormXhttp.transportHost = "new.example.test";
setRealityTarget(targetFormXhttp, "next.example.test", 443, "vless-xhttp-reality");
assert.equal(targetFormXhttp.transportHost, "next.example.test");

const targetFormH2 = { endpointHost: "192.0.2.9", handshakeHost: "", transportHost: "" };
setRealityTarget(targetFormH2, "new.example.test", 8443, "vless-http2-reality");
assert.deepEqual(targetFormH2, { endpointHost: "192.0.2.9", handshakeHost: "new.example.test", handshakePort: 8443, transportHost: "new.example.test" });
targetFormH2.transportHost = "custom.example.test";
setRealityTarget(targetFormH2, "other.example.test", 443, "vless-http2-reality");
assert.equal(targetFormH2.transportHost, "custom.example.test");

const parsedItems = parseRealityCheckOutput([
  "NGP_TLS_ITEM=a.example|443|ok|h2|0.017120|",
  "NGP_TLS_ITEM=d.example|443|ok|h2|0.021000||200|Direct",
  "NGP_TLS_ITEM=e.example|443|ok|h2|0.015000||200|CF",
  "NGP_TLS_ITEM=f.example|443|ok|h2|0.019000|https://target.example|301|Direct",
  "NGP_TLS_ITEM=b.example|443|no_h2|http/1.1|0.010000|",
  "NGP_TLS_ITEM=c.example|443|timeout|none||timed out||",
].join("\n"));
assert.deepEqual(parsedItems, [
  {
    host: "a.example", port: 443, status: "ok", ok: true, alpn: "h2", elapsedMs: 17, detail: "",
    httpCode: null, cdn: "", isRedirect: false, hasPublicCdn: false, warnings: [],
  },
  {
    host: "d.example", port: 443, status: "ok", ok: true, alpn: "h2", elapsedMs: 21, detail: "",
    httpCode: 200, cdn: "Direct", isRedirect: false, hasPublicCdn: false, warnings: [],
  },
  {
    host: "e.example", port: 443, status: "ok", ok: true, alpn: "h2", elapsedMs: 15, detail: "",
    httpCode: 200, cdn: "CF", isRedirect: false, hasPublicCdn: true, warnings: ["检测到 CF CDN"],
  },
  {
    host: "f.example", port: 443, status: "ok", ok: true, alpn: "h2", elapsedMs: 19, detail: "https://target.example",
    httpCode: 301, cdn: "Direct", isRedirect: true, hasPublicCdn: false, warnings: ["HTTP 301 跳转"],
  },
  {
    host: "b.example", port: 443, status: "no_h2", ok: false, alpn: "http/1.1", elapsedMs: 10, detail: "",
    httpCode: null, cdn: "", isRedirect: false, hasPublicCdn: false, warnings: [],
  },
  {
    host: "c.example", port: 443, status: "timeout", ok: false, alpn: "none", elapsedMs: null, detail: "timed out",
    httpCode: null, cdn: "", isRedirect: false, hasPublicCdn: false, warnings: [],
  },
]);
assert.equal(formatRealityCheckStatus(parsedItems[0]).tone, "ok");
assert.equal(formatRealityCheckStatus(parsedItems[0]).short, "17 ms");
assert.equal(formatRealityCheckStatus(parsedItems[1]).tone, "ok");
assert.match(formatRealityCheckStatus(parsedItems[1]).text, /纯源站/);
assert.equal(formatRealityCheckStatus(parsedItems[2]).tone, "warning");
assert.equal(formatRealityCheckStatus(parsedItems[2]).short, "15 ms · CF");
assert.equal(formatRealityCheckStatus(parsedItems[3]).tone, "warning");
assert.equal(formatRealityCheckStatus(parsedItems[3]).short, "19 ms · HTTP 301");
assert.equal(formatRealityCheckStatus(parsedItems[4]).short, "无 h2");
assert.equal(formatRealityCheckStatus(parsedItems[5]).short, "超时");

const checkClient = mockTaskClient({ execute: "NGP_TLS_ITEM=test.example|8443|ok|h2|0.017120||200|Direct" });
const checkOptions = { pollIntervalMs: 0, timeoutMs: 100 };
assert.deepEqual(
  await checkRealityDomain(checkClient, "token", "uuid", "TEST.Example.", 8443, checkOptions),
  {
    host: "test.example", port: 8443, status: "ok", ok: true, alpn: "h2", elapsedMs: 17, detail: "",
    httpCode: 200, cdn: "Direct", isRedirect: false, hasPublicCdn: false, warnings: [],
  },
);
assert.deepEqual(checkClient.calls[0].params.task_type.execute.args.slice(-2), ["reality-check", "test.example:8443"]);

const sniFetchClient = mockTaskClient({ execute: sampleSniMarkdown });
const fetchedCatalog = await fetchRealitySniStatusFromNode(sniFetchClient, "token", "uuid", checkOptions);
assert.equal(fetchedCatalog.via, "node");
assert.equal(fetchedCatalog.groups.length, 3);

const realitySniFetchScriptBody = readFileSync(
  new URL("../src/lib/scripts/reality_sni_fetch.sh", import.meta.url),
  "utf8",
);
const realitySniFetchSyntax = spawnSync("sh", ["-n"], { input: realitySniFetchScriptBody, encoding: "utf8" });
assert.equal(realitySniFetchSyntax.status, 0, realitySniFetchSyntax.stderr);

const noH2Result = await checkRealityDomain(
  mockTaskClient({ execute: "NGP_TLS_ITEM=test.example|443|no_h2|http/1.1|0.010000|" }),
  "token",
  "uuid",
  "test.example",
  443,
  checkOptions,
);
assert.equal(noH2Result.status, "no_h2");
assert.equal(noH2Result.ok, false);
assert.equal(noH2Result.elapsedMs, 10);

const batchCheckClient = mockTaskClient({
  execute: [
    "NGP_TLS_ITEM=a.example|443|ok|h2|0.025000|",
    "NGP_TLS_ITEM=b.example|443|no_h2|http/1.1|0.012000|",
    "NGP_TLS_ITEM=c.example|443|timeout|none||connect timeout",
  ].join("\n"),
});
const batchCheckResults = await checkRealityDomains(
  batchCheckClient,
  "token",
  "uuid",
  [
    { host: "A.Example.", port: 443 },
    { host: "b.example", port: 443 },
    { host: "a.example", port: 443 },
    { host: "c.example", port: 443 },
  ],
  checkOptions,
);
assert.equal(batchCheckResults.length, 3);
assert.deepEqual(
  batchCheckClient.calls[0].params.task_type.execute.args.slice(-4),
  ["reality-check", "a.example:443", "b.example:443", "c.example:443"],
);
assert.equal(batchCheckResults[0].ok, true);
assert.equal(batchCheckResults[1].status, "no_h2");
assert.equal(batchCheckResults[2].status, "timeout");
await assert.rejects(checkRealityDomain(checkClient, "token", "uuid", "https://test.example/path", 443), /完整的目标域名/);
await assert.rejects(checkRealityDomains(checkClient, "token", "uuid", [], checkOptions), /完整的目标域名/);
await assert.rejects(
  checkRealityDomains(
    mockTaskClient({ execute: "NGP_TLS_ITEM=a.example|443|ok|h2|0.010000|" }),
    "token",
    "uuid",
    [{ host: "a.example", port: 443 }, { host: "b.example", port: 443 }],
    checkOptions,
  ),
  /完整的 TLS 检查结果/,
);

const realityCheckScriptBody = readFileSync(
  new URL("../src/lib/scripts/reality_check.sh", import.meta.url),
  "utf8",
);
const realityCheckSyntax = spawnSync("sh", ["-n"], { input: realityCheckScriptBody, encoding: "utf8" });
assert.equal(realityCheckSyntax.status, 0, realityCheckSyntax.stderr);
const missingTargetCheck = spawnSync("sh", ["-c", realityCheckScriptBody, "reality-check"], { encoding: "utf8" });
assert.notEqual(missingTargetCheck.status, 0);
assert.match(missingTargetCheck.stdout, /NGP_ERROR=missing_targets/);
const closedServer = net.createServer();
await new Promise((resolve) => closedServer.listen(0, "127.0.0.1", resolve));
const closedPort = closedServer.address().port;
await new Promise((resolve) => closedServer.close(resolve));
const localProbe = spawnSync(
  "sh",
  ["-c", realityCheckScriptBody, "reality-check", `127.0.0.1:${closedPort}`],
  { encoding: "utf8" },
);
assert.equal(localProbe.status, 0, localProbe.stderr);
assert.match(localProbe.stdout, new RegExp(`^NGP_TLS_ITEM=127\\.0\\.0\\.1\\|${closedPort}\\|connect_failed\\|none\\|\\|[^|]*\\|\\|\\s*$`));

const realityScanScript = buildRealityScanScript({ targets: "198.51.100.0/24" });
const realityScanSyntax = spawnSync("sh", ["-n"], { input: realityScanScript, encoding: "utf8" });
assert.equal(realityScanSyntax.status, 0, realityScanSyntax.stderr);
assert.match(realityScanScript, /RealiTLScanner-linux-amd64/);
assert.match(realityScanScript, /RealiTLScanner-linux-arm64/);
assert.match(realityScanScript, /curl -fsSL/);
assert.match(realityScanScript, /timeout "\$SCAN_DURATION" "\$REALITL"/);
assert.doesNotMatch(realityScanScript, /timeout "\$SCAN_DURATION"s/);
assert.match(realityScanScript, /reality_scanner_download_failed/);

const ipTaskClient = mockTaskClient({ ip: ["198.51.100.8", "2001:db8::8"] });
const nodeAddresses = await readNodeIpAddresses(ipTaskClient, "token", "uuid", {
  pollIntervalMs: 0,
  timeoutMs: 100,
});
assert.deepEqual(nodeAddresses, { ipv4: "198.51.100.8", ipv6: "2001:db8::8" });
assert.equal(ipTaskClient.calls[0].params.task_type, "ip");
assert.deepEqual(ipTaskClient.calls[1].params.task_data_query.condition, [
  { task_id: 42 },
  { type: "ip" },
]);

const executeTaskClient = mockTaskClient({ execute: "ok\n" });
const executeResult = await runExecuteTask(executeTaskClient, "token", "uuid", "true", [], {
  pollIntervalMs: 0,
  timeoutMs: 100,
});
assert.equal(executeResult.output, "ok");

const failedExecuteClient = {
  async rpc(method) {
    if (method === "task_create_task") return { id: 43 };
    if (method === "task_query") {
      return [{
        success: false,
        error_message: "exit status 1",
        task_event_result: { execute: "NGP_ERROR=release_checksum_mismatch" },
      }];
    }
    throw new Error(`unexpected RPC method: ${method}`);
  },
};
await assert.rejects(
  runExecuteTask(failedExecuteClient, "token", "uuid", "false", [], {
    pollIntervalMs: 0,
    timeoutMs: 100,
  }),
  /exit status 1\nNGP_ERROR=release_checksum_mismatch/,
);
assert.equal(formatHostPort("2001:db8::8", 443), "[2001:db8::8]:443");

const startControlScript = buildControlScript("start");
assert.match(startControlScript, /export NGP_ACTION='start'/);
for (const action of ["start", "restart", "stop", "status"]) {
  const script = buildControlScript(action);
  const body = script.slice(script.indexOf("export NGP_ACTION="));
  const helpers = `
set -eu
ngp_root() { if [ "$1" = test ]; then return 0; fi; "$@"; }
ngp_singbox_bin() { echo fixture_singbox; }
fixture_singbox() { echo "checking $*"; return 1; }
ngp_migrate_legacy_meta() { :; }
ngp_error() { echo "NGP_ERROR=$1"; exit 1; }
ngp_service_enable() { echo enabled-service; }
ngp_service_start() { echo started-service; }
ngp_service_restart() { echo restarted-service; }
ngp_service_stop() { echo stopped-service; }
ngp_service_active() { echo inactive; }
ngp_service_enabled() { echo disabled; }
ngp_service_manager() { echo systemd; }
`;
  const run = (input) => spawnSync("sh", [], { input: input + body, encoding: "utf8" });
  const result = run(helpers);
  if (action === "start" || action === "restart") {
    assert.equal(result.status, 1);
    assert.match(result.stdout, /checking check -c \/etc\/sing-box\/config\.json\nNGP_ERROR=singbox_config_rejected/);
    assert.doesNotMatch(result.stdout, /-service/);
    const valid = run(helpers + '\nfixture_singbox() { return 0; }\n');
    assert.equal(valid.status, 0);
    assert.ok(valid.stdout.includes(action === "start" ? "enabled-service\nstarted-service" : "restarted-service"));
  } else {
    assert.equal(result.status, 0);
    assert.doesNotMatch(result.stdout, /checking/);
  }
}

const upgradeScript = buildUpgradeScript();
const upgradeSyntax = spawnSync("sh", ["-n"], {
  input: upgradeScript,
  encoding: "utf8",
});
assert.equal(upgradeSyntax.status, 0, upgradeSyntax.stderr);
assert.match(
  upgradeScript,
  /https:\/\/api\.github\.com\/repos\/SagerNet\/sing-box\/releases\/latest/,
);
assert.match(upgradeScript, /release_checksum_mismatch/);
assert.match(upgradeScript, /check -c "\$config_to_check"/);
assert.match(upgradeScript, /service_restart_failed_upgrade_rolled_back/);
assert.match(upgradeScript, /rollback_upgrade/);
assert.match(upgradeScript, /NGP_UPGRADE_STATUS/);
const migrationUpgradeScript = buildUpgradeScript({
  config: { log: { level: "warn" } },
  configSha256: "a".repeat(64),
  migrationCount: 1,
});
assert.match(migrationUpgradeScript, /export NGP_MIGRATION_COUNT='1'/);
assert.match(migrationUpgradeScript, /export NGP_MIGRATED_CONFIG_B64='[^']+'/);
assert.match(migrationUpgradeScript, /export NGP_EXPECTED_CONFIG_SHA256='a{64}'/);
assert.deepEqual(
  parseUpgradeOutput([
    "NGP_UPGRADE_STATUS=upgraded",
    "NGP_SINGBOX_VERSION_OLD=1.13.21",
    "NGP_SINGBOX_VERSION_NEW=1.14.0",
    "NGP_RELEASE_TAG=v1.14.0",
    "NGP_BACKUP_BIN=/usr/local/bin/sing-box.nodeget-pre-upgrade.bak",
    "NGP_BACKUP_CONFIG=/etc/sing-box/config.json.nodeget-pre-upgrade.bak",
    "NGP_MIGRATION_COUNT=7",
    `NGP_CONFIG_SHA256=${"b".repeat(64)}`,
    "NGP_SERVICE_ACTIVE=active",
  ].join("\n")),
  {
    status: "upgraded",
    oldVersion: "1.13.21",
    newVersion: "1.14.0",
    releaseTag: "v1.14.0",
    backupBin: "/usr/local/bin/sing-box.nodeget-pre-upgrade.bak",
    backupConfig: "/etc/sing-box/config.json.nodeget-pre-upgrade.bak",
    migrationCount: 7,
    configSha256: "b".repeat(64),
    serviceActive: "active",
  },
);

const legacy114Config = {
  dns: {
    servers: [
      { tag: "local", address: "local" },
      {
        tag: "remote",
        address: "https://dns.example/dns-query",
        address_resolver: "local",
        address_strategy: "prefer_ipv4",
      },
      { tag: "blocked", address: "rcode://refused" },
      { tag: "fakeip", address: "fakeip" },
    ],
    rules: [
      { domain: "blocked.example", server: "blocked" },
      { outbound: "any", server: "local" },
    ],
    fakeip: { enabled: true, inet4_range: "198.18.0.0/15" },
    independent_cache: true,
  },
  outbounds: [
    {
      type: "socks",
      tag: "proxy",
      server: "proxy.example",
      server_port: 1080,
      domain_strategy: "prefer_ipv4",
    },
  ],
  route: { final: "proxy" },
  experimental: { cache_file: { enabled: true, store_rdrc: true } },
};
const legacy114Snapshot = structuredClone(legacy114Config);
const migrated114 = migrateSingBoxConfigFor114(legacy114Config);
assert.deepEqual(legacy114Config, legacy114Snapshot);
assert.ok(migrated114.changes.length >= 7);
assert.deepEqual(migrated114.config.dns.servers, [
  { tag: "local", type: "local" },
  {
    tag: "remote",
    type: "https",
    server: "dns.example",
    path: "/dns-query",
    domain_resolver: { server: "local", strategy: "prefer_ipv4" },
  },
  { tag: "fakeip", type: "fakeip", inet4_range: "198.18.0.0/15" },
]);
assert.deepEqual(migrated114.config.dns.rules, [
  { domain: "blocked.example", action: "predefined", rcode: "REFUSED" },
]);
assert.equal("fakeip" in migrated114.config.dns, false);
assert.equal("independent_cache" in migrated114.config.dns, false);
assert.deepEqual(migrated114.config.route, {
  final: "proxy",
  default_domain_resolver: { server: "local" },
});
assert.deepEqual(migrated114.config.outbounds[0].domain_resolver, {
  server: "local",
  strategy: "prefer_ipv4",
});
assert.equal("domain_strategy" in migrated114.config.outbounds[0], false);
assert.deepEqual(migrated114.config.experimental.cache_file, {
  enabled: true,
  store_dns: true,
});

assert.throws(
  () => migrateSingBoxConfigFor114({
    dns: {
      servers: [{ tag: "local", address: "local" }],
      rules: [{ outbound: "any", domain: "example.com", server: "local" }],
    },
  }),
  /包含条件或动作.*无法等价自动迁移/,
);
const modern114Config = {
  dns: { servers: [{ type: "local", tag: "local" }] },
  outbounds: [{ type: "direct", tag: "direct", domain_resolver: "local" }],
  route: { final: "direct" },
};
const modern114 = migrateSingBoxConfigFor114(modern114Config);
assert.deepEqual(modern114, { config: modern114Config, changes: [] });
assert.notEqual(modern114.config, modern114Config);

for (let index = 0; index < 20; index += 1) {
  const pair = generateLocalRealityKeypair();
  const privateBytes = decodeBase64Url(pair.privateKey);
  const privateDer = Buffer.concat([
    Buffer.from("302e020100300506032b656e04220420", "hex"),
    privateBytes,
  ]);
  const privateKey = createPrivateKey({ key: privateDer, format: "der", type: "pkcs8" });
  const publicBytes = createPublicKey(privateKey)
    .export({ format: "der", type: "spki" })
    .subarray(-32);
  assert.deepEqual(publicBytes, decodeBase64Url(pair.publicKey));
}

for (const [index, protocol] of PROTOCOLS.entries()) {
  if (protocol.engine === "xray") continue;
  const form = makeForm(protocol, index);
  const generatedInbound = buildSingBoxInbound(protocol.id, form);
  assert.equal(generatedInbound.tag, `nodeget-${protocol.id}-${form.endpointPort}`);
  assert.equal(generatedInbound.listen, "::", `missing dual-stack listen for ${protocol.id}`);
  const shareUri = buildShareUri(protocol.id, form, "test");
  assert.ok(shareUri, `missing URI for ${protocol.id}`);
  if (protocol.id === "socks") assert.match(shareUri, /^socks5:\/\//);
  const parsedNextHop = parseNextHopUri(
    shareUri,
    "nodeget-next-hop-test-" + index,
  );
  assert.equal(
    parsedNextHop.type,
    protocol.family,
    "next-hop URI parsing mismatch for " + protocol.id,
  );
  assert.equal(parsedNextHop.server, form.endpointHost);
  assert.equal(parsedNextHop.tag, "nodeget-next-hop-test-" + index);

  const entry = {
    id: String(index),
    tag: `nodeget-${protocol.id}`,
    protocolId: protocol.id,
    form,
  };
  const singboxExport = JSON.parse(buildSingboxOutboundsExport([entry], "test"));
  assert.equal(singboxExport.outbounds.length, 1, `missing sing-box export for ${protocol.id}`);
  assert.match(buildClashYamlExport([entry], "test"), new RegExp(entry.tag));
}

const ipv6RealityProtocol = PROTOCOLS.find((item) => item.id === "vless-reality");
const ipv6RealityForm = makeForm(ipv6RealityProtocol);
ipv6RealityForm.endpointHost = "2001:db8::8";
assert.ok(
  buildShareUri(ipv6RealityProtocol.id, ipv6RealityForm, "ipv6")
    .includes("@[2001:db8::8]:"),
);

const baseConfig = {
  dns: { servers: [{ tag: "local", address: "local" }] },
  outbounds: [{ type: "block", tag: "blocked" }],
  route: { final: "blocked" },
  experimental: { cache_file: { enabled: true } },
  inbounds: [{ type: "mixed", tag: "foreign" }],
};
const mergedConfig = buildSingBoxConfig({
  baseConfig,
  foreignInbounds: baseConfig.inbounds,
  inbounds: [{ type: "vless", tag: "managed" }],
});
assert.deepEqual(mergedConfig.dns, baseConfig.dns);
assert.deepEqual(mergedConfig.outbounds, baseConfig.outbounds);
assert.deepEqual(mergedConfig.route, baseConfig.route);
assert.deepEqual(mergedConfig.experimental, baseConfig.experimental);
assert.deepEqual(mergedConfig.inbounds.map((item) => item.tag), ["foreign", "managed"]);

const nextHopSecret = "do-not-leak-this-password";
const nextHopEntry = {
  id: "managed-next-hop",
  tag: "nodeget-socks-1080",
  protocolId: "socks",
  form: {
    ...emptyInboundForm(),
    endpointHost: "198.51.100.9",
    endpointPort: 1080,
    nextHopEnabled: true,
    nextHopUri:
      "socks5://proxy-user:" + nextHopSecret + "@[2001:db8::20]:1081",
  },
};
const managedNextHops = buildManagedNextHops([nextHopEntry]);
assert.equal(managedNextHops.outbounds.length, 1);
assert.equal(managedNextHops.outbounds[0].server, "2001:db8::20");
assert.equal(managedNextHops.outbounds[0].password, nextHopSecret);
assert.equal(managedNextHops.routeRules[0].inbound[0], nextHopEntry.tag);
assert.equal(managedNextHops.routeRules[0].action, "route");
assert.ok(isManagedNextHopTag(managedNextHops.outbounds[0].tag));
assert.doesNotMatch(managedNextHops.outbounds[0].tag, /do-not-leak/);
assert.deepEqual(describeNextHopUri(nextHopEntry.form.nextHopUri), {
  type: "socks",
  label: "SOCKS5",
  endpoint: "[2001:db8::20]:1081",
});

const nextHopBaseConfig = {
  inbounds: [{ type: "mixed", tag: "foreign" }],
  outbounds: [
    { type: "block", tag: "blocked" },
    {
      type: "socks",
      tag: "nodeget-next-hop-stale",
      server: "192.0.2.1",
      server_port: 1,
    },
  ],
  route: {
    rules: [
      { inbound: ["foreign"], action: "route", outbound: "blocked" },
      {
        inbound: ["nodeget-old"],
        action: "route",
        outbound: "nodeget-next-hop-stale",
      },
    ],
    final: "nodeget-next-hop-stale",
  },
};
const nextHopMergedConfig = buildSingBoxConfig({
  baseConfig: nextHopBaseConfig,
  foreignInbounds: nextHopBaseConfig.inbounds,
  inbounds: [{ type: "socks", tag: nextHopEntry.tag }],
  managedOutbounds: managedNextHops.outbounds,
  managedRouteRules: managedNextHops.routeRules,
});
assert.deepEqual(
  nextHopMergedConfig.outbounds.map((outbound) => outbound.tag),
  ["direct", "blocked", managedNextHops.outbounds[0].tag],
);
assert.deepEqual(nextHopMergedConfig.route.rules, [
  managedNextHops.routeRules[0],
  nextHopBaseConfig.route.rules[0],
]);
assert.equal(nextHopMergedConfig.route.final, "direct");

const nextHopRemovedConfig = buildSingBoxConfig({
  baseConfig: nextHopMergedConfig,
  foreignInbounds: nextHopBaseConfig.inbounds,
  inbounds: [],
});
assert.deepEqual(nextHopRemovedConfig.outbounds, [
  { type: "direct", tag: "direct" },
  { type: "block", tag: "blocked" },
]);
assert.deepEqual(nextHopRemovedConfig.route.rules, [nextHopBaseConfig.route.rules[0]]);
assert.equal(nextHopRemovedConfig.route.final, "direct");

const nextHopFallbackConfig = buildSingBoxConfig({
  baseConfig: {},
  inbounds: [{ type: "socks", tag: nextHopEntry.tag }],
  managedOutbounds: managedNextHops.outbounds,
  managedRouteRules: managedNextHops.routeRules,
});
assert.equal(nextHopFallbackConfig.outbounds[0].tag, "direct");
assert.equal(nextHopFallbackConfig.route.final, "direct");

const domainNextHopEntry = {
  ...nextHopEntry,
  tag: "nodeget-socks-domain",
  form: {
    ...nextHopEntry.form,
    nextHopUri: "socks5://proxy-user:secret@proxy.example:1080",
  },
};
const domainNextHops = buildManagedNextHops([domainNextHopEntry]);
const domainNextHopConfig = buildSingBoxConfig({
  baseConfig: {
    dns: {
      servers: [{ type: "udp", tag: "existing-dns", server: "1.1.1.1" }],
    },
    outbounds: [{ type: "direct", tag: "direct" }],
    route: { final: "direct" },
  },
  inbounds: [{ type: "socks", tag: domainNextHopEntry.tag }],
  managedOutbounds: domainNextHops.outbounds,
  managedRouteRules: domainNextHops.routeRules,
});
assert.deepEqual(domainNextHopConfig.dns.servers, [
  { type: "udp", tag: "existing-dns", server: "1.1.1.1" },
  { type: "local", tag: "nodeget-next-hop-local" },
]);
assert.deepEqual(
  domainNextHopConfig.outbounds.at(-1).domain_resolver,
  { server: "nodeget-next-hop-local", strategy: "prefer_ipv4" },
);
assert.equal("domain_resolver" in nextHopFallbackConfig.outbounds.at(-1), false);

const domainNextHopRemovedConfig = buildSingBoxConfig({
  baseConfig: domainNextHopConfig,
  inbounds: [],
});
assert.deepEqual(domainNextHopRemovedConfig.dns.servers, [
  { type: "udp", tag: "existing-dns", server: "1.1.1.1" },
]);
assert.throws(
  () => parseNextHopUri("socks5://127.0.0.1:1080?unsupported=1"),
  /暂不支持 URI 参数：unsupported/,
);
const httpNextHop = parseNextHopUri(
  "http://proxy-user:p%40ss@proxy.example:3128",
);
assert.equal(httpNextHop.type, "http");
assert.equal(httpNextHop.username, "proxy-user");
assert.equal(httpNextHop.password, "p@ss");
assert.equal(httpNextHop.server_port, 3128);
const httpsNextHop = parseNextHopUri("https://proxy.example");
assert.equal(httpsNextHop.server_port, 443);
assert.equal(httpsNextHop.tls.enabled, true);
const legacyShadowsocksUri =
  "ss://" + Buffer.from("aes-128-gcm:secret@203.0.113.20:8388").toString("base64");
const legacyShadowsocks = parseNextHopUri(legacyShadowsocksUri);
assert.equal(legacyShadowsocks.type, "shadowsocks");
assert.equal(legacyShadowsocks.method, "aes-128-gcm");
assert.equal(legacyShadowsocks.password, "secret");
assert.equal(legacyShadowsocks.server, "203.0.113.20");

const shadowsocks2022Protocol = PROTOCOLS.find((item) => item.id === "shadowsocks");
const shadowsocks2022Form = makeForm(shadowsocks2022Protocol);
shadowsocks2022Form.password = "MDEy+MzQvNTY:Nzg@OWFiY2RlZg==";
const shadowsocks2022Uri = buildShareUri(
  shadowsocks2022Protocol.id,
  shadowsocks2022Form,
  "SS 2022",
);
const shadowsocks2022UserInfo = shadowsocks2022Uri
  .slice("ss://".length)
  .split("@", 1)[0];
assert.doesNotMatch(shadowsocks2022UserInfo, /[+/=:]/);
assert.equal(
  decodeBase64Url(shadowsocks2022UserInfo).toString("utf8"),
  `${shadowsocks2022Form.method}:${shadowsocks2022Form.password}`,
);
const parsedShadowsocks2022 = parseNextHopUri(shadowsocks2022Uri);
assert.equal(parsedShadowsocks2022.method, shadowsocks2022Form.method);
assert.equal(parsedShadowsocks2022.password, shadowsocks2022Form.password);

const legacyShadowsocksForm = {
  ...shadowsocks2022Form,
  method: "aes-128-gcm",
  password: "legacy-secret",
};
const generatedLegacyShadowsocksUri = buildShareUri(
  shadowsocks2022Protocol.id,
  legacyShadowsocksForm,
  "Legacy SS",
);
const generatedLegacyUserInfo = generatedLegacyShadowsocksUri
  .slice("ss://".length)
  .split("@", 1)[0];
assert.doesNotMatch(generatedLegacyUserInfo, /[+/=]/);
const parsedGeneratedLegacyShadowsocks = parseNextHopUri(generatedLegacyShadowsocksUri);
assert.equal(parsedGeneratedLegacyShadowsocks.method, legacyShadowsocksForm.method);
assert.equal(parsedGeneratedLegacyShadowsocks.password, legacyShadowsocksForm.password);
const packetEncodingVless = parseNextHopUri(
  "vless://8099ce00-9d8f-4c7b-bf21-4f7c050082a3@203.0.113.20:443" +
    "?encryption=none&type=tcp&packetEncoding=xudp",
);
assert.equal(packetEncodingVless.packet_encoding, "xudp");
const advancedTuic = parseNextHopUri(
  "tuic://8099ce00-9d8f-4c7b-bf21-4f7c050082a3:secret@203.0.113.20:443" +
    "?sni=example.com&udp_relay_mode=native&zero_rtt_handshake=1",
);
assert.equal(advancedTuic.udp_relay_mode, "native");
assert.equal(advancedTuic.zero_rtt_handshake, true);
const invalidVmessPayload = Buffer.from(
  JSON.stringify({
    add: "203.0.113.20",
    port: "443",
    id: "8099ce00-9d8f-4c7b-bf21-4f7c050082a3",
    aid: "invalid",
  }),
).toString("base64");
assert.throws(
  () => parseNextHopUri("vmess://" + invalidVmessPayload),
  /Alter ID 无效/,
);
assert.throws(
  () => parseNextHopUri("hy2://secret@203.0.113.20:443?mport=50000-40000"),
  /起始端口不能大于结束端口/,
);
assert.throws(
  () => parseNextHopUri("hy2://secret@203.0.113.20:443?upmbps=fast"),
  /upmbps需要大于 0/,
);

const stateOutput = [
  `NGP_CONFIG_SHA256=${"c".repeat(64)}`,
  "NGP_CONFIG_BEGIN",
  JSON.stringify(baseConfig),
  "NGP_CONFIG_END",
  "NGP_META_BEGIN",
  JSON.stringify({ version: 2, inbounds: [] }),
  "NGP_META_END",
].join("\n");
const state = parseReadStateOutput(stateOutput);
assert.equal(state.configSha256, "c".repeat(64));
assert.equal(state.foreignInbounds.length, 1);
assert.equal(state.configParseError, false);
assert.equal(state.metaParseError, false);
assert.equal(
  parseReadStateOutput(`${stateOutput}\n[... Output truncated, 20 bytes omitted ...]`)
    .outputTruncated,
  true,
);

const storedShadowsocksPassword = "MDEy+MzQvNTY/Nzg@OWFiY2RlZg==";
const storedShadowsocksEntry = {
  id: "stored-shadowsocks",
  tag: "nodeget-shadowsocks-23456",
  protocolId: "shadowsocks",
  form: {
    ...shadowsocks2022Form,
    endpointPort: 23456,
    password: storedShadowsocksPassword,
  },
};
const storedShadowsocksState = parseReadStateOutput([
  "NGP_CONFIG_BEGIN",
  "{}",
  "NGP_CONFIG_END",
  "NGP_META_BEGIN",
  JSON.stringify({ version: 2, inbounds: [storedShadowsocksEntry] }),
  "NGP_META_END",
].join("\n"));
const restoredShadowsocksForm = storedShadowsocksState.meta.inbounds[0].form;
assert.equal(restoredShadowsocksForm.password, storedShadowsocksPassword);
const restoredShadowsocksUri = buildShareUri(
  "shadowsocks",
  restoredShadowsocksForm,
  "stored",
);
assert.equal(
  parseNextHopUri(restoredShadowsocksUri).password,
  storedShadowsocksPassword,
);

const vmessProtocol = PROTOCOLS.find((item) => item.id === "vmess-ws");
const vmessForm = makeForm(vmessProtocol);
const vmessPayload = JSON.parse(
  Buffer.from(buildShareUri(vmessProtocol.id, vmessForm).slice("vmess://".length), "base64")
    .toString("utf8"),
);
assert.equal(vmessPayload.path, "/nodeget");

const trojanProtocol = PROTOCOLS.find((item) => item.id === "trojan-ws-tls");
const trojanUri = new URL(buildShareUri(trojanProtocol.id, makeForm(trojanProtocol)));
assert.equal(trojanUri.searchParams.get("type"), "ws");
assert.equal(trojanUri.searchParams.get("path"), "/nodeget");

const vmessQuic = PROTOCOLS.find((item) => item.id === "vmess-quic");
const vmessQuicInbound = buildSingBoxInbound(vmessQuic.id, makeForm(vmessQuic));
assert.equal(vmessQuicInbound.transport.type, "quic");
assert.equal(vmessQuicInbound.tls.enabled, true);

assert.equal(shadowsocksPasswordBytes("2022-blake3-aes-128-gcm"), 16);
assert.equal(shadowsocksPasswordBytes("2022-blake3-aes-256-gcm"), 32);
assert.equal(shadowsocksPasswordBytes("2022-blake3-chacha20-poly1305"), 32);

const vlessWsTlsInbound = buildSingBoxInbound("vless-ws-tls", makeForm(PROTOCOLS.find((item) => item.id === "vless-ws-tls")));
assert.deepEqual(vlessWsTlsInbound.tls.alpn, ["http/1.1"]);
assert.equal(vlessWsTlsInbound.tls.server_name, "www.example.com");
const vlessWsTlsUri = new URL(buildShareUri("vless-ws-tls", makeForm(PROTOCOLS.find((item) => item.id === "vless-ws-tls"))));
assert.equal(vlessWsTlsUri.searchParams.get("alpn"), "http/1.1");

const trojanWsTlsUrl = new URL(buildShareUri(trojanProtocol.id, makeForm(trojanProtocol)));
assert.equal(trojanWsTlsUrl.searchParams.get("alpn"), "http/1.1");
const trojanWsTlsInbound = buildSingBoxInbound(trojanProtocol.id, makeForm(trojanProtocol));
assert.deepEqual(trojanWsTlsInbound.tls.alpn, ["http/1.1"]);

const vlessHttpUpgradeInbound = buildSingBoxInbound("vless-httpupgrade-tls", makeForm(PROTOCOLS.find((item) => item.id === "vless-httpupgrade-tls")));
assert.deepEqual(vlessHttpUpgradeInbound.tls.alpn, ["http/1.1"]);
const vmessWsTlsInbound = buildSingBoxInbound("vmess-ws-tls", makeForm(PROTOCOLS.find((item) => item.id === "vmess-ws-tls")));
assert.deepEqual(vmessWsTlsInbound.tls.alpn, ["http/1.1"]);

for (const nonHttp11Id of ["vless-h2-tls", "vless-grpc-tls", "trojan-tls", "tuic", "anytls", "hysteria2"]) {
  const nonHttp11Inbound = buildSingBoxInbound(nonHttp11Id, makeForm(PROTOCOLS.find((item) => item.id === nonHttp11Id)));
  assert.equal("alpn" in nonHttp11Inbound.tls, false, `unexpected tls.alpn for ${nonHttp11Id}`);
  assert.equal(nonHttp11Inbound.tls.server_name, "www.example.com");
}

const ssInbound = buildSingBoxInbound("shadowsocks", makeForm(shadowsocks2022Protocol));
assert.equal("network" in ssInbound, false);
assert.equal("multiplex" in ssInbound, false);

const hysteriaProtocol = PROTOCOLS.find((item) => item.id === "hysteria2");
const hy2DefaultInbound = buildSingBoxInbound(hysteriaProtocol.id, makeForm(hysteriaProtocol));
assert.equal(hy2DefaultInbound.ignore_client_bandwidth, true);
assert.equal("up_mbps" in hy2DefaultInbound, false);
assert.equal("down_mbps" in hy2DefaultInbound, false);
assert.equal("masquerade" in hy2DefaultInbound, false);

const hy2BrutalInbound = buildSingBoxInbound(hysteriaProtocol.id, {
  ...makeForm(hysteriaProtocol),
  upMbps: 200,
  downMbps: 0,
  masquerade: "https://example.com/",
});
assert.equal("ignore_client_bandwidth" in hy2BrutalInbound, false);
assert.equal(hy2BrutalInbound.up_mbps, 200);
assert.equal(hy2BrutalInbound.masquerade, "https://example.com/");
assert.equal(
  buildSingBoxInbound(hysteriaProtocol.id, { ...makeForm(hysteriaProtocol), masquerade: "file:///var/www" }).masquerade,
  "file:///var/www",
);
assert.equal(validateMasqueradeUrl("https://example.com/"), "");
assert.equal(validateMasqueradeUrl("file:///var/www"), "");
assert.notEqual(validateMasqueradeUrl("ftp://bad.example"), "");
assert.throws(
  () => buildSingBoxInbound(hysteriaProtocol.id, { ...makeForm(hysteriaProtocol), masquerade: "ftp://bad.example" }),
  /伪装地址/,
);
assert.throws(
  () => buildSingBoxInbound(hysteriaProtocol.id, { ...makeForm(hysteriaProtocol), masquerade: "file://relative/path" }),
  /伪装地址/,
);

const guardedSingboxEntry = {
  ...nextHopEntry,
  form: { ...nextHopEntry.form, abuseGuard: true },
};
const foreignRuleMatchingNodeget = { inbound: [nextHopEntry.tag], domain_suffix: [".blocked.test"], action: "reject" };
const foreignRuleDifferentAction = { inbound: [nextHopEntry.tag], port: [25], action: "route", outbound: "blocked" };
assert.equal(isManagedSingBoxAbuseRule(foreignRuleMatchingNodeget), false);
assert.equal(isManagedSingBoxAbuseRule(foreignRuleDifferentAction), false);
assert.deepEqual(buildManagedSingBoxAbuseRules([nextHopEntry]), []);

const guardedSingboxDeployment = buildEngineDeployment("singbox", [guardedSingboxEntry], {
  foreignInbounds: [],
  config: {
    inbounds: [],
    outbounds: [{ type: "direct", tag: "direct" }, { type: "block", tag: "blocked" }],
    route: { final: "direct", rules: [foreignRuleMatchingNodeget, foreignRuleDifferentAction] },
  },
});
assert.equal("rule_set" in guardedSingboxDeployment.config.route, false);
assert.deepEqual(guardedSingboxDeployment.config.route.rules.slice(0, 4), [
  { inbound: [guardedSingboxEntry.tag], action: "sniff" },
  { inbound: [guardedSingboxEntry.tag], protocol: ["bittorrent"], action: "reject" },
  { inbound: [guardedSingboxEntry.tag], port: [25], action: "reject" },
  { inbound: [guardedSingboxEntry.tag], ip_is_private: true, action: "reject" },
]);
assert.equal(guardedSingboxDeployment.config.route.rules[4].inbound[0], guardedSingboxEntry.tag);
assert.equal(guardedSingboxDeployment.config.route.rules[4].action, "route");
assert.deepEqual(guardedSingboxDeployment.config.route.rules.slice(5), [
  foreignRuleMatchingNodeget,
  foreignRuleDifferentAction,
]);

const unguardedSingboxDeployment = buildEngineDeployment(
  "singbox",
  [{ ...guardedSingboxEntry, form: { ...guardedSingboxEntry.form, abuseGuard: false, nextHopEnabled: false } }],
  { config: guardedSingboxDeployment.config, foreignInbounds: [] },
);
assert.deepEqual(unguardedSingboxDeployment.config.route.rules, [
  foreignRuleMatchingNodeget,
  foreignRuleDifferentAction,
]);

const hysteriaEntry = {
  id: "hysteria2",
  tag: "nodeget-hysteria2",
  protocolId: hysteriaProtocol.id,
  form: makeForm(hysteriaProtocol),
};
const hysteriaOutbound = JSON.parse(
  buildSingboxOutboundsExport([hysteriaEntry], "test"),
).outbounds[0];
assert.deepEqual(hysteriaOutbound.server_ports, ["30000:30100"]);
assert.equal("server_port" in hysteriaOutbound, false);

const vueFiles = [
  new URL("../src/App.vue", import.meta.url),
  ...readdirSync(new URL("../src/components", import.meta.url))
    .filter((name) => name.endsWith(".vue"))
    .sort()
    .map((name) => new URL(`../src/components/${name}`, import.meta.url)),
];
for (const fileUrl of vueFiles) {
  const filename = fileUrl.pathname;
  const source = readFileSync(fileUrl, "utf8");
  const { descriptor, errors } = parse(source, { filename });
  assert.deepEqual(errors, [], `Vue SFC parse errors in ${filename}`);
  const bindings =
    descriptor.script || descriptor.scriptSetup
      ? compileScript(descriptor, { id: filename }).bindings
      : {};
  if (!descriptor.template) continue;
  const compiled = compileTemplate({
    source: descriptor.template.content,
    filename,
    id: filename,
    compilerOptions: { bindingMetadata: bindings },
  });
  assert.deepEqual(compiled.errors, [], `Vue template compile errors in ${filename}`);
  const unresolved = [
    ...new Set(
      [...compiled.code.matchAll(/_ctx\.([A-Za-z0-9_$]+)/g)]
        .map((match) => match[1])
        .filter((name) => !name.startsWith("$")),
    ),
  ];
  assert.deepEqual(unresolved, [], `Unresolved template bindings in ${filename}`);
}

await import("./verify-execution.mjs");
await import("./verify-xhttp.mjs");
console.log(`verified ${PROTOCOLS.length} protocols and deployment safety invariants`);
