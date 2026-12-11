<script setup>
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import { getProtocol } from "@/lib/protocols";
import {
  findRealityDomainRegion,
  formatRealityCheckStatus,
  guessRealityRegion,
  normalizeRealityDomain,
  parseRealityTargetInput,
  setRealityTarget,
} from "@/lib/realityTools";
import { useSingboxPanel } from "@/composables/useSingboxPanel";

const {
  activeTab,
  batchMode,
  currentNodeName,
  form,
  protocol,
  realityCatalog,
  realityCatalogSyncing,
  realityCatalogError,
  selectedInboundId,
  selectedProtocolId,
  selectedUuid,
  syncRealityCatalog,
  validation,
  verifyCurrentRealityTarget,
  verifyRealityTargets,
} = useSingboxPanel();

const allPresets = computed(() => {
  const groups = realityCatalog.value?.groups || [];
  let order = 0;
  return groups.flatMap((group) =>
    (group.items || []).map((item) => ({
      domain: item.domain,
      desc: item.desc || "",
      cdn: item.cdn || "",
      region: group.region,
      order: order++,
    })),
  );
});
const regionTabs = computed(() => [
  "全部",
  ...(realityCatalog.value?.groups || []).map((group) => group.region),
]);
const totalPresetsCount = computed(() => allPresets.value.length);
const catalogSummaryText = computed(() => {
  const catalog = realityCatalog.value;
  const sourceLabel = catalog?.source === "remote" ? "SNI_STATUS.md" : "内置清单";
  const updated = catalog?.updatedAt ? ` · ${catalog.updatedAt}` : "";
  return `${sourceLabel}${updated} · ${totalPresetsCount.value} 站`;
});

const pickerOpen = ref(false);
const search = ref("");
const selectedRegion = ref("全部");
const userPickedRegion = ref(false);
const checkingCurrent = ref(false);
const batchChecking = ref(false);
const autoRecommending = ref(false);
const probingKeys = ref(new Set());
const rpcError = ref("");
const recommendNote = ref("");
const probeCacheByNode = reactive({});

let singleAbort = null;
let batchAbort = null;

const guessedRegion = computed(() => guessRealityRegion(currentNodeName.value));
const normalizedCurrentHost = computed(() => normalizeRealityDomain(form.handshakeHost));
const currentRegionTag = computed(() =>
  findRealityDomainRegion(form.handshakeHost, realityCatalog.value?.groups),
);
const validPort = computed(() => {
  const port = Number(form.handshakePort);
  return Number.isInteger(port) && port >= 1 && port <= 65535;
});
const targetPort = computed(() => (validPort.value ? Number(form.handshakePort) : 443));

function makeSpec(host, port = targetPort.value) {
  const normalized = normalizeRealityDomain(host);
  const portNum = Number(port);
  if (!normalized || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535) return "";
  return `${normalized}:${portNum}`;
}

function getCached(host, port = targetPort.value) {
  const uuid = selectedUuid.value;
  const spec = makeSpec(host, port);
  if (!uuid || !spec) return null;
  return probeCacheByNode[uuid]?.[spec] || null;
}

function storeResults(uuid, items) {
  if (!uuid || !Array.isArray(items)) return;
  if (!probeCacheByNode[uuid]) probeCacheByNode[uuid] = {};
  for (const item of items) {
    const spec = makeSpec(item.host, item.port);
    if (spec) probeCacheByNode[uuid][spec] = item;
  }
}

const currentCachedResult = computed(() => {
  if (!normalizedCurrentHost.value || !validPort.value) return null;
  return getCached(normalizedCurrentHost.value, Number(form.handshakePort));
});

const statusBanner = computed(() => {
  if (rpcError.value) {
    return { tone: "error", text: rpcError.value };
  }
  if (currentCachedResult.value) {
    const formatted = formatRealityCheckStatus(currentCachedResult.value);
    if (recommendNote.value) {
      return { tone: formatted.tone, text: `${recommendNote.value} · ${formatted.text}` };
    }
    return { tone: formatted.tone, text: formatted.text };
  }
  if (recommendNote.value) {
    return { tone: "error", text: recommendNote.value };
  }
  return null;
});

const filteredEntries = computed(() => {
  const term = search.value.trim().toLowerCase();
  const port = targetPort.value;
  return allPresets.value
    .filter((item) => {
      if (selectedRegion.value !== "全部" && item.region !== selectedRegion.value) return false;
      if (!term) return true;
      return (
        item.domain.includes(term) ||
        item.region.toLowerCase().includes(term) ||
        item.desc.toLowerCase().includes(term)
      );
    })
    .map((item) => {
      const cached = getCached(item.domain, port);
      return { ...item, cached, spec: `${item.domain}:${port}` };
    })
    .sort((a, b) => {
      const rank = (entry) => {
        if (entry.cached?.ok && !entry.cached?.warnings?.length) return 0;
        if (entry.cached?.ok) return 1;
        if (!entry.cached) return 2;
        return 3;
      };
      const rankDiff = rank(a) - rank(b);
      if (rankDiff !== 0) return rankDiff;
      if (a.cached?.ok && b.cached?.ok) {
        const msDiff = (a.cached.elapsedMs ?? Infinity) - (b.cached.elapsedMs ?? Infinity);
        if (msDiff !== 0) return msDiff;
      }
      return a.order - b.order;
    });
});

function abortSingle() {
  singleAbort?.abort();
  singleAbort = null;
  checkingCurrent.value = false;
}

function abortBatch() {
  batchAbort?.abort();
  batchAbort = null;
  batchChecking.value = false;
  autoRecommending.value = false;
  probingKeys.value = new Set();
}

watch(
  selectedUuid,
  () => {
    abortSingle();
    abortBatch();
    rpcError.value = "";
    recommendNote.value = "";
    userPickedRegion.value = false;
    selectedRegion.value = regionTabs.value.includes(guessedRegion.value)
      ? guessedRegion.value
      : "全部";
  },
  { immediate: true },
);

watch(guessedRegion, (region) => {
  if (!userPickedRegion.value) {
    selectedRegion.value = regionTabs.value.includes(region) ? region : "全部";
  }
});

watch(regionTabs, (tabs) => {
  if (!tabs.includes(selectedRegion.value)) {
    selectedRegion.value = tabs.includes(guessedRegion.value) ? guessedRegion.value : "全部";
  }
});

watch(pickerOpen, (open) => {
  if (open) {
    void syncRealityCatalog({ force: false, silent: true });
  }
});

watch(
  [selectedInboundId, selectedProtocolId, () => form.handshakeHost, () => form.handshakePort],
  () => {
    abortSingle();
    rpcError.value = "";
    recommendNote.value = "";
  },
  { flush: "sync" },
);

onBeforeUnmount(() => {
  abortSingle();
  abortBatch();
});

function syncHostChange(prevHost, nextValue, nextPort = null) {
  const protocolId = selectedProtocolId.value;
  const proto = getProtocol(protocolId);
  const requiresTransportHost = Boolean(proto?.requiredFields?.includes("transportHost"));
  const supportsTransportHost = Boolean(proto?.fields?.includes("transportHost"));
  if (
    supportsTransportHost &&
    ((requiresTransportHost && !form.transportHost) ||
      (form.transportHost && form.transportHost === prevHost))
  ) {
    form.transportHost = nextValue;
    if (requiresTransportHost) {
      validation.validateField(form, protocolId, "transportHost");
    }
  }
  form.handshakeHost = nextValue;
  if (nextPort != null) {
    form.handshakePort = nextPort;
    validation.markTouched("handshakePort");
    validation.validateField(form, protocolId, "handshakePort");
  }
  validation.markTouched("handshakeHost");
  validation.validateField(form, protocolId, "handshakeHost");
}

function onHostInput(event) {
  syncHostChange(form.handshakeHost, event.target.value);
}

function onHostPaste(event) {
  const text = event.clipboardData?.getData("text") || "";
  const parsed = parseRealityTargetInput(text);
  if (!parsed) return;
  const needsRewrite =
    /:\/\/|[/:]/.test(text) ||
    text !== text.trim() ||
    text.trim().endsWith(".") ||
    text.trim() !== parsed.host;
  if (!needsRewrite) return;
  event.preventDefault();
  syncHostChange(form.handshakeHost, parsed.host, parsed.port);
}

function onHostBlur() {
  const raw = String(form.handshakeHost || "");
  const parsed = parseRealityTargetInput(raw);
  if (parsed && (raw !== parsed.host || parsed.port != null)) {
    syncHostChange(form.handshakeHost, parsed.host, parsed.port);
  } else {
    validation.markTouched("handshakeHost");
    validation.validateField(form, selectedProtocolId.value, "handshakeHost");
  }
}

function onPortChange() {
  validation.markTouched("handshakePort");
  validation.validateField(form, selectedProtocolId.value, "handshakePort");
}

function isRequired(key) {
  return validation.isRequired(selectedProtocolId.value, key);
}

function hostError() {
  return validation.fieldError("handshakeHost");
}

function portError() {
  return validation.fieldError("handshakePort");
}

function chooseRegion(region) {
  selectedRegion.value = region;
  userPickedRegion.value = true;
}

function selectCandidate(domain, port = targetPort.value) {
  const protocolId = selectedProtocolId.value;
  setRealityTarget(form, domain, port, protocolId);
  validation.markTouched("handshakeHost");
  validation.validateField(form, protocolId, "handshakeHost");
  if (protocol.value?.requiredFields?.includes("transportHost")) {
    validation.validateField(form, protocolId, "transportHost");
  }
  if (!validPort.value) {
    validation.validateField(form, protocolId, "handshakePort");
  }
}

async function checkCurrentTarget() {
  abortSingle();
  rpcError.value = "";
  recommendNote.value = "";
  const controller = new AbortController();
  singleAbort = controller;
  checkingCurrent.value = true;
  const uuid = selectedUuid.value;
  try {
    const item = await verifyCurrentRealityTarget(controller.signal);
    if (!controller.signal.aborted) {
      storeResults(uuid, [item]);
    }
  } catch (error) {
    if (!controller.signal.aborted) {
      rpcError.value = `检查失败：${error.message}`;
    }
  } finally {
    if (singleAbort === controller) {
      singleAbort = null;
      checkingCurrent.value = false;
    }
  }
}

async function probeTargets(targets, mode) {
  if (!targets.length || !selectedUuid.value) return null;
  abortBatch();
  rpcError.value = "";
  recommendNote.value = "";
  const controller = new AbortController();
  batchAbort = controller;
  const uuid = selectedUuid.value;
  const port = targetPort.value;
  const specs = targets.map((host) => ({ host, port }));
  probingKeys.value = new Set(specs.map((item) => `${item.host}:${item.port}`));
  if (mode === "recommend") autoRecommending.value = true;
  else batchChecking.value = true;

  try {
    const results = await verifyRealityTargets(specs, controller.signal);
    if (controller.signal.aborted) return null;
    storeResults(uuid, results);
    return results;
  } catch (error) {
    if (!controller.signal.aborted) {
      rpcError.value = `测速失败：${error.message}`;
    }
    return null;
  } finally {
    if (batchAbort === controller) {
      batchAbort = null;
      batchChecking.value = false;
      autoRecommending.value = false;
      probingKeys.value = new Set();
    }
  }
}

async function probeCurrentRegion() {
  const domains = filteredEntries.value.map((entry) => entry.domain);
  await probeTargets(domains, "batch");
}

function collectRecommendDomains() {
  const seen = new Set();
  const groups = realityCatalog.value?.groups || [];
  const addRegion = (regionName) => {
    const group = groups.find((item) => item.region === regionName);
    if (!group) return;
    for (const item of group.items || []) seen.add(item.domain);
  };
  if (selectedRegion.value !== "全部") {
    addRegion(selectedRegion.value);
    addRegion("通用");
  } else if (guessedRegion.value) {
    addRegion(guessedRegion.value);
    addRegion("通用");
  } else {
    for (const item of allPresets.value) seen.add(item.domain);
  }
  return [...seen];
}

async function recommendFastest() {
  const port = targetPort.value;
  const domains = collectRecommendDomains();
  const results = await probeTargets(domains, "recommend");
  if (!results) return;
  const okItems = results
    .filter((item) => item.ok)
    .sort((a, b) => (a.elapsedMs ?? Infinity) - (b.elapsedMs ?? Infinity));
  const best = okItems.find((item) => !item.warnings?.length) || okItems[0];
  if (!best) {
    rpcError.value = "当前候选均未通过 TLS 1.3 + HTTP/2 验证，建议前往 Reality 筛选器扫描同网段";
    return;
  }
  selectCandidate(best.host, port);
  const bestRegion = findRealityDomainRegion(best.host, realityCatalog.value?.groups);
  if (selectedRegion.value !== "全部" && bestRegion && bestRegion !== selectedRegion.value) {
    selectedRegion.value = bestRegion;
    userPickedRegion.value = true;
  }
  recommendNote.value = `已自动选用最快目标 ${best.host}`;
}

function badgeForEntry(entry) {
  if (probingKeys.value.has(entry.spec)) {
    return { tone: "probing", label: "测速中…" };
  }
  if (entry.cached) {
    const formatted = formatRealityCheckStatus(entry.cached);
    return { tone: formatted.tone, label: formatted.short };
  }
  return { tone: "idle", label: "未测" };
}

function isSelectedDomain(domain) {
  return normalizedCurrentHost.value === domain;
}

function goToScanner() {
  activeTab.value = "reality";
}
</script>

<template>
  <div class="reality-target-block">
    <div class="reality-target-row">
      <label class="field reality-host-field">
        <span class="field-label reality-label-row">
          <span>
            REALITY 握手目标 / SNI
            <span v-if="isRequired('handshakeHost')" class="required-star">*</span>
          </span>
          <span v-if="currentRegionTag" class="reality-region-tag">{{ currentRegionTag }}</span>
        </span>
        <input
          :value="form.handshakeHost"
          class="input"
          :class="{ 'has-error': hostError() }"
          type="text"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          placeholder="输入域名、粘贴 URL，或从右侧候选测速选用"
          @input="onHostInput"
          @paste="onHostPaste"
          @blur="onHostBlur"
        />
      </label>

      <label class="field reality-port-field">
        <span class="field-label">
          SNI 端口
          <span v-if="isRequired('handshakePort')" class="required-star">*</span>
        </span>
        <input
          v-model.number="form.handshakePort"
          class="input"
          :class="{ 'has-error': portError() }"
          type="number"
          min="1"
          max="65535"
          @input="onPortChange"
          @blur="onPortChange"
        />
      </label>

      <div class="reality-target-actions">
        <button
          type="button"
          class="button"
          :disabled="checkingCurrent || !selectedUuid || !normalizedCurrentHost || !validPort"
          @click="checkCurrentTarget"
        >
          {{ checkingCurrent ? "验证中…" : "验证" }}
        </button>
        <button
          type="button"
          class="button"
          :class="{ 'is-active': pickerOpen }"
          :aria-expanded="pickerOpen"
          @click="pickerOpen = !pickerOpen"
        >
          {{ pickerOpen ? "收起候选 ▴" : "候选 / 测速 ▾" }}
        </button>
      </div>
    </div>

    <div v-if="hostError() || portError()" class="reality-field-errors">
      <div v-if="hostError()" class="field-error">{{ hostError() }}</div>
      <div v-if="portError()" class="field-error">SNI 端口：{{ portError() }}</div>
    </div>

    <div v-if="statusBanner" class="reality-status" :class="`is-${statusBanner.tone}`" role="status">
      <span class="reality-status-dot" aria-hidden="true" />
      <span class="reality-status-text">{{ statusBanner.text }}</span>
      <span v-if="batchMode && selectedUuid" class="reality-status-node">
        当前验证节点：{{ currentNodeName }}
      </span>
    </div>

    <div v-if="pickerOpen" class="reality-picker">
      <div class="reality-regions" role="tablist" aria-label="按地区筛选 REALITY 候选域名">
        <button
          v-for="region in regionTabs"
          :key="region"
          type="button"
          class="reality-region-pill"
          :class="{
            'is-active': selectedRegion === region,
            'is-guessed': guessedRegion === region,
          }"
          @click="chooseRegion(region)"
        >
          <span>{{ region }}</span>
          <span v-if="guessedRegion === region" class="reality-region-badge">推荐</span>
        </button>
      </div>

      <div class="reality-picker-toolbar">
        <input
          v-model="search"
          class="input small"
          type="search"
          placeholder="筛选域名、地区或站点说明"
        />
        <div class="reality-picker-buttons">
          <button
            type="button"
            class="button small"
            :disabled="!selectedUuid || batchChecking || autoRecommending || !filteredEntries.length"
            @click="probeCurrentRegion"
          >
            {{ batchChecking ? "测速中…" : selectedRegion === "全部" ? "全部测速" : "测速本地区" }}
          </button>
          <button
            type="button"
            class="button small primary"
            :disabled="!selectedUuid || batchChecking || autoRecommending"
            @click="recommendFastest"
          >
            {{ autoRecommending ? "推荐中…" : "一键推荐" }}
          </button>
        </div>
      </div>

      <div v-if="filteredEntries.length" class="reality-candidate-grid">
        <button
          v-for="entry in filteredEntries"
          :key="entry.domain"
          type="button"
          class="reality-candidate"
          :class="{ 'is-selected': isSelectedDomain(entry.domain) }"
          @click="selectCandidate(entry.domain)"
        >
          <div class="reality-candidate-main">
            <span class="reality-candidate-domain">{{ entry.domain }}</span>
            <span class="reality-candidate-meta">
              <template v-if="selectedRegion === '全部'">
                {{ entry.desc ? `${entry.region} · ${entry.desc}` : entry.region }}
              </template>
              <template v-else>
                {{ entry.desc || entry.region }}
              </template>
              <template v-if="isSelectedDomain(entry.domain)"> · 已选用</template>
            </span>
          </div>
          <span class="reality-probe-badge" :class="`is-${badgeForEntry(entry).tone}`">
            {{ badgeForEntry(entry).label }}
          </span>
        </button>
      </div>
      <div v-else class="empty">没有匹配的候选域名。</div>

      <div class="reality-picker-foot">
        <div class="reality-picker-foot-meta">
          <span class="reality-picker-note">
            {{ catalogSummaryText }} · 节点 <strong>{{ currentNodeName }}</strong>（端口 {{ targetPort }}）
          </span>
          <span v-if="realityCatalogError" class="reality-picker-catalog-error">
            同步失败（已沿用当前清单）：{{ realityCatalogError }}
          </span>
        </div>
        <div class="reality-picker-foot-actions">
          <button
            type="button"
            class="button small"
            :disabled="realityCatalogSyncing"
            @click="syncRealityCatalog({ force: true, silent: false })"
          >
            {{ realityCatalogSyncing ? "同步中…" : "同步最新清单" }}
          </button>
          <button type="button" class="button small ghost" @click="goToScanner">
            去 Reality 筛选器扫描同网段 →
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
