import { resolveWsOrigin } from "./context";
import { WebSocketRPCClient } from "./wsRpcClient";
import {
  buildControlScript,
  buildDeployScript,
  buildPortJumpApplyScript,
  buildPortJumpRemoveScript,
  buildReadStateScript,
  buildRealityScanScript,
  buildUninstallScript,
  buildUpgradeScript,
  buildXrayDeployScript,
  buildXrayControlScript,
} from "./scripts";
import {
  parseConfirmedControlOutput,
  parseConfirmedDeployOutput,
  parseReadStateOutput,
  parseConfirmedUpgradeOutput,
  parseConfirmedXrayOutput,
} from "./state";
import { wrapExecuteCommand, validateExecuteRecord, collectSensitiveValues } from "./execution";
import {
  normalizeRealityDomain,
  parseRealityCheckOutput,
  parseSniStatusMarkdown,
} from "./realityTools";
import realityCheckScript from "./scripts/reality_check.sh?raw";
import realitySniFetchScript from "./scripts/reality_sni_fetch.sh?raw";

export function createNodegetClient() {
  return new WebSocketRPCClient(resolveWsOrigin());
}

export async function listNodeUuids(client, token) {
  const result = await client.rpc("nodeget-server_list_all_agent_uuid", { token });
  return Array.isArray(result?.uuids) ? result.uuids : [];
}

export async function listNodeNames(client, token, uuids) {
  if (!uuids.length) return {};
  const rows = await client.rpc("kv_get_multi_value", {
    token,
    namespace_key: uuids.map((uuid) => ({ namespace: uuid, key: "metadata_name" })),
  });
  const map = {};
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row?.namespace && row?.key === "metadata_name" && row.value) {
      map[row.namespace] = String(row.value);
    }
  }
  return map;
}

class AbortError extends Error {
  constructor(message = "aborted") {
    super(message);
    this.name = "AbortError";
  }
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AbortError());
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      cleanup();
      reject(new AbortError());
    };
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", onAbort);
    };
    signal?.addEventListener?.("abort", onAbort);
  });
}

async function runAgentTask(
  client,
  token,
  targetUuid,
  taskType,
  resultType,
  { timeoutMs = 240000, pollIntervalMs = 1200, signal, errorLabel = resultType } = {},
) {
  if (signal?.aborted) throw new AbortError();

  const created = await client.rpc(
    "task_create_task",
    {
      token,
      target_uuid: targetUuid,
      task_type: taskType,
    },
    15000,
  );
  const taskId = created?.id;
  if (taskId == null) throw new Error("task_create_task: missing id");

  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    await sleep(pollIntervalMs, signal);
    const rows = await client.rpc(
      "task_query",
      {
        token,
        task_data_query: { condition: [{ task_id: taskId }, { type: resultType }] },
      },
      15000,
    );
    const record = Array.isArray(rows) ? rows[0] : null;
    if (!record) continue;
    if (record.success === true || (resultType === "execute" && record.success === false)) {
      return { taskId, record };
    }
    if (record.success === false) {
      const resultDetail = record.task_event_result?.[resultType];
      const detail = typeof resultDetail === "string" ? resultDetail.trim() : "";
      throw new Error(
        [record.error_message, detail].filter(Boolean).join("\n") ||
          `${resultType} failed: ${errorLabel}`,
      );
    }
  }
  throw new Error(`${resultType} timeout: ${errorLabel}`);
}

export async function runExecuteTask(
  client,
  token,
  targetUuid,
  command,
  args = [],
  options = {},
) {
  const execution = wrapExecuteCommand(command, args);
  const result = await runAgentTask(
    client,
    token,
    targetUuid,
    { execute: { cmd: execution.cmd, args: execution.args } },
    "execute",
    { ...options, errorLabel: command },
  );
  return {
    ...result,
    ...validateExecuteRecord(result.record, execution.id, { sensitiveValues: [token, ...(options.sensitiveValues || [])].filter(Boolean) }),
  };
}

export async function readNodeIpAddresses(client, token, uuid, options = {}) {
  const result = await runAgentTask(client, token, uuid, "ip", "ip", {
    timeoutMs: 30000,
    ...options,
    errorLabel: "node IP",
  });
  const addresses = result.record.task_event_result?.ip;
  const normalize = (value) => (typeof value === "string" ? value.trim() : "");
  return {
    ipv4: normalize(Array.isArray(addresses) ? addresses[0] : ""),
    ipv6: normalize(Array.isArray(addresses) ? addresses[1] : ""),
  };
}

async function runShell(client, token, uuid, script, options = {}) {
  return runExecuteTask(client, token, uuid, "sh", ["-c", script], options);
}

export async function readNodeState(client, token, uuid, options = {}) {
  let result;
  try {
    result = await runShell(client, token, uuid, buildReadStateScript(), {
      timeoutMs: 60000,
      ...options,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/NGP_(?:XRAY_)?(?:CONFIG|META)_BEGIN/.test(message)) {
      const codes = message.match(/^NGP_ERROR=[A-Za-z0-9_-]+$/gm) || [];
      throw new Error(`节点状态读取失败，原始配置输出已隐藏。${codes.join("；")}`);
    }
    throw error;
  }
  const state = parseReadStateOutput(result.output);
  if (state.outputTruncated) {
    throw new Error("节点状态输出被 NodeGet 截断，已停止操作以避免覆盖现有配置");
  }
  if (state.configParseError) {
    throw new Error("节点 sing-box 配置读回不完整或 JSON 无效，已停止操作");
  }
  if (state.metaParseError) {
    throw new Error("NodeGet sing-box 元数据读回不完整或 JSON 无效，已停止操作");
  }
  if (state.xray.configParseError || state.xray.metaParseError) {
    throw new Error("Xray 配置或元数据不完整，已停止操作以避免覆盖现有配置");
  }
  if (!state.xray.configSha256 || !state.xray.metaSha256 || state.scalars.XRAY_STATE_COMPLETE !== "1") {
    throw new Error("Xray 状态读回不完整，请重新读取后再操作");
  }
  return { ...state, rawOutput: result.output };
}

export async function deployXrayState(client, token, uuid, payload, options = {}) {
  const result = await runShell(client, token, uuid, buildXrayDeployScript(payload), {
    timeoutMs: 360000,
    sensitiveValues: collectSensitiveValues(payload),
    ...options,
  });
  return { ...parseConfirmedXrayOutput(result.output, payload.upgrade ? "upgrade" : "deploy"), rawOutput: result.output };
}

export async function controlXrayService(client, token, uuid, action, options = {}) {
  const result = await runShell(client, token, uuid, buildXrayControlScript(action), {
    timeoutMs: 120000,
    ...options,
  });
  return { ...parseConfirmedXrayOutput(result.output, `control-${action}`), rawOutput: result.output };
}

export async function deployNodeState(client, token, uuid, payload, options = {}) {
  const result = await runShell(client, token, uuid, buildDeployScript(payload), {
    timeoutMs: 360000,
    sensitiveValues: collectSensitiveValues(payload),
    ...options,
  });
  return { ...parseConfirmedDeployOutput(result.output), rawOutput: result.output };
}

export async function controlSingboxService(client, token, uuid, action, options = {}) {
  const result = await runShell(client, token, uuid, buildControlScript(action), {
    timeoutMs: 120000,
    ...options,
  });
  return { ...parseConfirmedControlOutput(result.output, action), rawOutput: result.output };
}

export async function upgradeSingbox(client, token, uuid, payload = {}, options = {}) {
  const result = await runShell(client, token, uuid, buildUpgradeScript(payload), {
    timeoutMs: 360000,
    sensitiveValues: collectSensitiveValues(payload),
    ...options,
  });
  return { ...parseConfirmedUpgradeOutput(result.output), rawOutput: result.output };
}

export async function uninstallSingbox(client, token, uuid, options = {}) {
  const result = await runShell(client, token, uuid, buildUninstallScript(), {
    timeoutMs: 120000,
    ...options,
  });
  return { rawOutput: result.output };
}

export async function runRealityScan(client, token, uuid, params, options = {}) {
  const script = buildRealityScanScript(params);
  const timeoutBase = Math.max(180000, Number(params?.duration || 60) * 1000 + 180000);
  const result = await runShell(client, token, uuid, script, {
    timeoutMs: options.timeoutMs ?? timeoutBase,
    ...options,
  });
  return { rawOutput: result.output };
}

export async function checkRealityDomains(client, token, uuid, targets, options = {}) {
  if (!Array.isArray(targets) || !targets.length) {
    throw new Error("请输入完整的目标域名");
  }
  const deduped = new Map();
  for (const target of targets) {
    const host = normalizeRealityDomain(target?.host);
    if (!host) throw new Error("请输入完整的目标域名");
    const port = Number(target?.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error("请输入有效的握手端口");
    }
    const spec = `${host}:${port}`;
    if (!deduped.has(spec)) deduped.set(spec, spec);
  }
  const specs = [...deduped.values()];
  if (specs.length > 45) throw new Error("单次最多同时验证 45 个目标");
  const timeoutMs = specs.length > 12 ? 60000 : specs.length > 1 ? 45000 : 30000;
  const result = await runExecuteTask(
    client,
    token,
    uuid,
    "sh",
    ["-c", realityCheckScript, "reality-check", ...specs],
    { timeoutMs, ...options },
  );
  const parsed = parseRealityCheckOutput(result.output);
  if (!parsed.length) throw new Error("节点未返回完整的 TLS 检查结果");
  const bySpec = new Map(parsed.map((item) => [`${item.host}:${item.port}`, item]));
  const ordered = specs.map((spec) => bySpec.get(spec));
  if (ordered.some((item) => !item)) {
    throw new Error("节点未返回完整的 TLS 检查结果");
  }
  return ordered;
}

export async function checkRealityDomain(client, token, uuid, domain, port, options = {}) {
  const [item] = await checkRealityDomains(
    client,
    token,
    uuid,
    [{ host: domain, port }],
    options,
  );
  return item;
}

export async function fetchRealitySniStatusFromNode(client, token, uuid, options = {}) {
  const result = await runExecuteTask(
    client,
    token,
    uuid,
    "sh",
    ["-c", realitySniFetchScript, "reality-sni-fetch"],
    { timeoutMs: 25000, ...options },
  );
  return {
    ...parseSniStatusMarkdown(result.output),
    via: "node",
  };
}

export async function applyPortJump(client, token, uuid, payload, options = {}) {
  const result = await runShell(client, token, uuid, buildPortJumpApplyScript(payload), {
    timeoutMs: 60000,
    ...options,
  });
  return { rawOutput: result.output };
}

export async function removePortJumpUnits(client, token, uuid, serviceNames, options = {}) {
  if (!serviceNames.length) return { rawOutput: "" };
  const result = await runShell(
    client,
    token,
    uuid,
    buildPortJumpRemoveScript(serviceNames),
    { timeoutMs: 60000, ...options },
  );
  return { rawOutput: result.output };
}
