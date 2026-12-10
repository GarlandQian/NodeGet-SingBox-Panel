<script setup>
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { getProtocolFields } from "@/lib/protocols";
import { REALITY_DOMAIN_GROUPS, setRealityTarget } from "@/lib/realityTools";
import { describeNextHopUri } from "@/lib/nextHop";
import { useSingboxPanel } from "@/composables/useSingboxPanel";

const { protocol, selectedProtocolId, selectedInboundId, selectedUuid, form, validation, regenSecret, verifyCurrentRealityTarget } = useSingboxPanel();
const checkingTarget = ref(false);
const targetResult = ref("");
let targetCheck;

function resetTargetCheck() {
  targetCheck?.abort();
  checkingTarget.value = false;
  targetResult.value = "";
}
watch([selectedUuid, selectedInboundId, selectedProtocolId, () => form.handshakeHost, () => form.handshakePort], resetTargetCheck, { flush: "sync" });
onBeforeUnmount(resetTargetCheck);

function chooseTarget(event) {
  if (event.target.value) {
    setRealityTarget(form, event.target.value);
    onChange("handshakeHost");
    event.target.value = "";
  }
}

async function checkTarget() {
  resetTargetCheck();
  const controller = new AbortController();
  targetCheck = controller;
  checkingTarget.value = true;
  try {
    const elapsed = await verifyCurrentRealityTarget(controller.signal);
    if (!controller.signal.aborted) targetResult.value = `证书有效 · TLS 1.3 · HTTP/2 · 建连 ${elapsed} ms`;
  } catch (error) {
    if (!controller.signal.aborted) targetResult.value = `检查失败：${error.message}`;
  } finally {
    if (!controller.signal.aborted) checkingTarget.value = false;
  }
}

const fields = computed(() => getProtocolFields(selectedProtocolId.value));
const extraFields = computed(() =>
  fields.value.filter(
    (field) =>
      !["endpointHost", "endpointPort", "handshakeHost", "handshakePort"].includes(
        field.key,
      ),
  ),
);

const nextHopPreview = computed(() => {
  if (!form.nextHopEnabled) return null;
  if (!String(form.nextHopUri || "").trim()) {
    return { error: "请填写下一跳节点 URI" };
  }
  try {
    return describeNextHopUri(form.nextHopUri);
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
});

function onChange(key, event) {
  if (key === "method") {
    form.method = event?.target?.value || form.method;
    regenSecret();
  }
  validation.markTouched(key);
  validation.validateField(form, selectedProtocolId.value, key);
}
function onBlur(key) {
  validation.markTouched(key);
  validation.validateField(form, selectedProtocolId.value, key);
}
function isRequired(key) {
  return validation.isRequired(selectedProtocolId.value, key);
}
function fieldError(key) {
  return validation.fieldError(key);
}
</script>

<template>
  <div class="form-body">
    <div class="panel-grid">
      <label class="field">
        <span class="field-label">
          域名 / IP
          <span v-if="isRequired('endpointHost')" class="required-star">*</span>
        </span>
        <input
          v-model="form.endpointHost"
          class="input"
          :class="{ 'has-error': fieldError('endpointHost') }"
          type="text"
          placeholder="example.com / 1.2.3.4 / 2001:db8::1"
          @input="onChange('endpointHost')"
          @blur="onBlur('endpointHost')"
        />
        <div v-if="fieldError('endpointHost')" class="field-error">
          {{ fieldError('endpointHost') }}
        </div>
      </label>

      <label class="field">
        <span class="field-label">
          端口
          <span v-if="isRequired('endpointPort')" class="required-star">*</span>
        </span>
        <input
          v-model.number="form.endpointPort"
          class="input"
          :class="{ 'has-error': fieldError('endpointPort') }"
          type="number"
          min="1"
          max="65535"
          @input="onChange('endpointPort')"
          @blur="onBlur('endpointPort')"
        />
        <div v-if="fieldError('endpointPort')" class="field-error">
          {{ fieldError('endpointPort') }}
        </div>
      </label>
    </div>

    <div v-if="protocol?.tlsMode !== 'none'" class="panel-grid">
      <label class="field">
        <span class="field-label">
          {{ protocol?.tlsMode === 'reality' ? 'REALITY 握手目标 / SNI' : 'SNI / 域名' }}
          <span v-if="isRequired('handshakeHost')" class="required-star">*</span>
        </span>
        <input
          v-model="form.handshakeHost"
          class="input"
          :class="{ 'has-error': fieldError('handshakeHost') }"
          type="text"
          :placeholder="protocol?.tlsMode === 'cert' ? 'proxy.example.com' : '输入域名或从下方选择'"
          @input="onChange('handshakeHost')"
          @blur="onBlur('handshakeHost')"
        />
        <div v-if="fieldError('handshakeHost')" class="field-error">
          {{ fieldError('handshakeHost') }}
        </div>
      </label>
      <label v-if="protocol?.tlsMode === 'reality'" class="field">
        <span class="field-label">
          SNI 端口
          <span v-if="isRequired('handshakePort')" class="required-star">*</span>
        </span>
        <input
          v-model.number="form.handshakePort"
          class="input"
          :class="{ 'has-error': fieldError('handshakePort') }"
          type="number"
          min="1"
          max="65535"
          @input="onChange('handshakePort')"
          @blur="onBlur('handshakePort')"
        />
        <div v-if="fieldError('handshakePort')" class="field-error">
          {{ fieldError('handshakePort') }}
        </div>
      </label>
    </div>

    <div v-if="protocol?.tlsMode === 'reality'" class="field">
      <div class="panel-grid">
        <select class="select" aria-label="按地区选择 REALITY 候选域名" @change="chooseTarget">
          <option value="">按机房地区选择候选域名</option>
          <optgroup v-for="[region, domains] in REALITY_DOMAIN_GROUPS" :key="region" :label="region">
            <option v-for="domain in domains" :key="domain" :value="domain">{{ domain }}</option>
          </optgroup>
        </select>
        <button class="button" :disabled="checkingTarget || !selectedUuid || !form.handshakeHost" @click="checkTarget">
          {{ checkingTarget ? '正在验证…' : '从当前节点验证域名' }}
        </button>
      </div>
      <div v-if="targetResult" class="field-hint" role="status">{{ targetResult }}</div>
    </div>

    <div class="panel-grid">
      <label v-for="field in extraFields" :key="field.key" class="field">
        <span class="field-label">
          {{ field.label }}
          <span v-if="isRequired(field.key)" class="required-star">*</span>
        </span>
        <input
          v-if="field.type === 'text' || field.type === 'number'"
          v-model="form[field.key]"
          class="input"
          :class="{ 'has-error': fieldError(field.key) }"
          :type="field.type"
          :min="field.min"
          :max="field.max"
          :placeholder="protocol?.xhttpMode === 'packet-up' && field.key === 'transportHost' ? '默认使用 SNI 域名' : field.placeholder"
          @input="onChange(field.key)"
          @blur="onBlur(field.key)"
        />
        <select
          v-else-if="field.type === 'select'"
          v-model="form[field.key]"
          class="select"
          :class="{ 'has-error': fieldError(field.key) }"
          @change="onChange(field.key, $event)"
          @blur="onBlur(field.key)"
        >
          <option v-for="option in field.options" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
        <div v-if="fieldError(field.key)" class="field-error">
          {{ fieldError(field.key) }}
        </div>
      </label>
    </div>

    <div v-if="protocol?.engine === 'xray'" class="field-hint">
      <template v-if="protocol.tlsMode === 'cert'">XHTTP 使用证书 TLS 和 packet-up。经 CDN 连接时，地址填 CDN 入口，SNI 填自己的代理域名，证书和私钥填节点上的文件路径。Host 留空时使用 SNI。</template>
      <template v-else>XHTTP 使用 REALITY 和 stream-one 直连节点。</template>
    </div>
    <section v-else class="next-hop-section">
      <label class="next-hop-toggle">
        <input v-model="form.nextHopEnabled" type="checkbox" />
        <span class="next-hop-switch" aria-hidden="true" />
        <span class="next-hop-toggle-label">通过下一跳节点出站</span>
        <span class="next-hop-mode">{{ form.nextHopEnabled ? "下一跳" : "直连" }}</span>
      </label>

      <label v-if="form.nextHopEnabled" class="field next-hop-uri-field">
        <span class="field-label">下一跳节点 URI</span>
        <textarea
          v-model="form.nextHopUri"
          class="textarea next-hop-uri-input"
          :class="{ 'has-error': nextHopPreview?.error }"
          rows="3"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          placeholder="socks5://user:password@host:port"
        />
        <div v-if="nextHopPreview?.error" class="field-error">
          {{ nextHopPreview.error }}
        </div>
        <div v-else-if="nextHopPreview" class="next-hop-preview">
          <span class="next-hop-preview-dot" aria-hidden="true" />
          <span>{{ nextHopPreview.label }}</span>
          <span class="next-hop-preview-endpoint">{{ nextHopPreview.endpoint }}</span>
        </div>
      </label>
    </section>

    <slot name="actions" />
  </div>
</template>
