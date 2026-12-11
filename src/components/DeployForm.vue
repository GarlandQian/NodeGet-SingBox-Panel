<script setup>
import { computed } from "vue";
import { getProtocolFields } from "@/lib/protocols";
import { describeNextHopUri } from "@/lib/nextHop";
import { useSingboxPanel } from "@/composables/useSingboxPanel";
import RealityTargetField from "@/components/RealityTargetField.vue";

const { protocol, selectedProtocolId, form, validation, regenSecret } = useSingboxPanel();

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
    return describeNextHopUri(form.nextHopUri, protocol.value?.engine || "singbox");
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
});

function fieldPlaceholder(field) {
  if (protocol.value?.xhttpMode === "packet-up" && field.key === "transportHost") {
    return "默认使用 SNI 域名";
  }
  if (selectedProtocolId.value === "vless-xhttp-reality" && field.key === "transportHost") {
    return "可选，留空不限制 Host";
  }
  if (selectedProtocolId.value === "vless-xhttp-tls" && field.key === "certPath") {
    return "/etc/ssl/fullchain.pem";
  }
  if (selectedProtocolId.value === "vless-xhttp-tls" && field.key === "keyPath") {
    return "/etc/ssl/privkey.pem";
  }
  return field.placeholder;
}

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

    <RealityTargetField v-if="protocol?.tlsMode === 'reality'" />

    <div v-else-if="protocol?.tlsMode !== 'none'" class="panel-grid">
      <label class="field">
        <span class="field-label">
          SNI / 域名
          <span v-if="isRequired('handshakeHost')" class="required-star">*</span>
        </span>
        <input
          v-model="form.handshakeHost"
          class="input"
          :class="{ 'has-error': fieldError('handshakeHost') }"
          type="text"
          placeholder="proxy.example.com"
          @input="onChange('handshakeHost')"
          @blur="onBlur('handshakeHost')"
        />
        <div v-if="fieldError('handshakeHost')" class="field-error">
          {{ fieldError('handshakeHost') }}
        </div>
      </label>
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
          :placeholder="fieldPlaceholder(field)"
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
      <template v-if="protocol.tlsMode === 'cert'">XHTTP 使用证书 TLS 和 packet-up（已默认启用 KeepAlive 与 XFF 透传）。经 CDN 连接时，地址填 CDN 入口，SNI 填自己的代理域名，证书和私钥填节点上的文件路径。Host 留空时使用 SNI。</template>
      <template v-else>XHTTP 使用 REALITY 和 stream-one（已默认启用 KeepAlive）。支持本机直出或通过下一跳节点出站。</template>
    </div>
    <section class="next-hop-section">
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
        <div v-if="protocol?.engine === 'xray'" class="field-hint">
          Xray (XHTTP) 下一跳支持 SOCKS5 / HTTP(S) / Shadowsocks / VLESS（含 XHTTP、REALITY）/ VMess / Trojan，不支持 Hysteria2 / TUIC / AnyTLS。
        </div>
      </label>
    </section>

    <section class="next-hop-section">
      <label class="next-hop-toggle">
        <input v-model="form.abuseGuard" type="checkbox" />
        <span class="next-hop-switch" aria-hidden="true" />
        <span class="next-hop-toggle-label">防滥用基础规则</span>
        <span class="next-hop-mode">{{ form.abuseGuard ? "已开启" : "关闭" }}</span>
      </label>
      <div v-if="form.abuseGuard" class="field-hint">
        仅对该入站生效：开启流量嗅探并拦截 BitTorrent、TCP 25 端口（SMTP）及私网 IP，不拦截国内流量，无外部规则库依赖。
      </div>
    </section>

    <slot name="actions" />
  </div>
</template>
