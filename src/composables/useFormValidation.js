import { reactive } from "vue";
import { validateMasqueradeUrl } from "@/lib/inbound";
import { FIELD_DEFS, getProtocol, getProtocolRequiredFields } from "@/lib/protocols";
import { normalizeRealityDomain } from "@/lib/realityTools";

const ERROR_REQUIRED = "必填";
const ERROR_NUMBER = "需要数字";

function validateOne(key, value, protocol, required) {
  const def = FIELD_DEFS[key];
  const isRequired = required.has(key);
  if (isRequired && (value == null || value === "" || (typeof value === "string" && !value.trim()))) {
    return ERROR_REQUIRED;
  }
  if (!def) return "";
  if (def.type === "number") {
    if (value === "" || value == null) return isRequired ? ERROR_REQUIRED : "";
    const num = Number(value);
    if (!Number.isFinite(num)) return ERROR_NUMBER;
    if (def.min != null && num < def.min) return `不能小于 ${def.min}`;
    if (def.max != null && num > def.max) return `不能大于 ${def.max}`;
  }
  if (key === "path" && value && !String(value).startsWith("/")) {
    return "需以 / 开头";
  }
  if (key === "handshakeHost" && value && String(value).trim()) {
    if (protocol.tlsMode === "reality" && !normalizeRealityDomain(value)) {
      return "请输入有效域名（如 www.example.com）";
    }
    if (protocol.tlsMode === "cert" && /[\s/:]/.test(String(value).trim())) {
      return "请输入有效域名，不要包含协议或路径";
    }
  }
  if (key === "masquerade" && value && String(value).trim()) {
    return validateMasqueradeUrl(value);
  }
  return "";
}

export function useFormValidation() {
  const errors = reactive({});
  const touched = reactive(new Set());

  const requiredKeysFor = (protocolId) => new Set(getProtocolRequiredFields(protocolId));

  const validateField = (form, protocolId, key) => {
    const protocol = getProtocol(protocolId);
    if (!protocol) return true;
    const required = requiredKeysFor(protocolId);
    const message = validateOne(key, form[key], protocol, required);
    if (message) errors[key] = message;
    else delete errors[key];
    return !message;
  };

  const validateAll = (form, protocolId) => {
    const protocol = getProtocol(protocolId);
    if (!protocol) return false;
    const required = requiredKeysFor(protocolId);
    const keys = [...new Set([...(protocol.fields || []), ...required])];
    let ok = true;
    for (const key of keys) {
      const message = validateOne(key, form[key], protocol, required);
      if (message) {
        errors[key] = message;
        touched.add(key);
        ok = false;
      } else {
        delete errors[key];
      }
    }
    if (!ok) {
      for (const key of required) touched.add(key);
    }
    return ok;
  };

  const markTouched = (key) => {
    touched.add(key);
  };

  const reset = () => {
    for (const key of Object.keys(errors)) delete errors[key];
    touched.clear();
  };

  const isRequired = (protocolId, key) => requiredKeysFor(protocolId).has(key);

  const fieldError = (key) => (touched.has(key) ? errors[key] || "" : "");

  return {
    errors,
    touched,
    validateField,
    validateAll,
    markTouched,
    reset,
    isRequired,
    fieldError,
  };
}
