"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const EFFORT_OPTIONS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
const MODALITY_OPTIONS = ["text", "image", "audio", "file"];

function buildAuthHeaders(apiKey) {
  const headers = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  return headers;
}

function joinUrl(base, suffix) {
  return `${String(base || "").replace(/\/+$/, "")}/${String(suffix || "").replace(/^\/+/, "")}`;
}

function catalogPath() {
  return path.join(os.homedir(), ".codex", "cpa-gui-model-catalog.json");
}

function loadCatalogHints() {
  try {
    const raw = JSON.parse(fs.readFileSync(catalogPath(), "utf8"));
    const models = Array.isArray(raw.models) ? raw.models : [];
    const map = new Map();
    for (const model of models) {
      if (!model || !model.slug) continue;
      const efforts = Array.isArray(model.supported_reasoning_levels)
        ? model.supported_reasoning_levels.map((item) => item && item.effort).filter(Boolean)
        : [];
      map.set(model.slug, {
        contextWindow: model.context_window || model.max_context_window || null,
        maxContextWindow: model.max_context_window || model.context_window || null,
        inputModalities: Array.isArray(model.input_modalities) ? model.input_modalities : null,
        defaultEffort: model.default_reasoning_level || null,
        reasoningEfforts: efforts,
        displayName: model.display_name || model.slug,
        description: model.description || "",
      });
    }
    return map;
  } catch {
    return new Map();
  }
}

let cachedCatalog = null;
function catalogHints() {
  if (!cachedCatalog) cachedCatalog = loadCatalogHints();
  return cachedCatalog;
}

function inferDefaultProfile(modelId) {
  const id = String(modelId || "").toLowerCase();
  const hint = catalogHints().get(modelId);
  if (hint) {
    return {
      contextWindow: hint.contextWindow || 272000,
      maxOutputTokens: 65536,
      inputModalities: hint.inputModalities || ["text"],
      supportedEfforts: hint.reasoningEfforts && hint.reasoningEfforts.length
        ? hint.reasoningEfforts
        : EFFORT_OPTIONS,
      defaultEffort: hint.defaultEffort || "medium",
      notes: hint.description || "",
      source: "catalog",
    };
  }
  let contextWindow = 272000;
  let modalities = ["text"];
  let efforts = ["off", "minimal", "low", "medium", "high", "xhigh"];
  if (/(gpt-4o|gpt-4\.1|gpt-5|gpt-6|o3|o4|gemini|claude|qwen|deepseek-v4)/.test(id)) {
    modalities = ["text", "image"];
  }
  if (/(o1|o3|o4|gpt-5|gpt-6|deepseek|gemini-4|kimi-k3|qwen3\.8|step-5)/.test(id)) {
    efforts = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
  }
  if (/gemini/.test(id)) contextWindow = 1000000;
  return {
    contextWindow,
    maxOutputTokens: 65536,
    inputModalities: modalities,
    supportedEfforts: efforts,
    defaultEffort: "medium",
    notes: "自动推断，可在模型能力中修改",
    source: "inferred",
  };
}

function normalizeProfile(raw, modelId) {
  const base = inferDefaultProfile(modelId);
  const source = raw || {};
  const modalities = Array.isArray(source.inputModalities) && source.inputModalities.length
    ? source.inputModalities.filter((m) => MODALITY_OPTIONS.includes(m))
    : base.inputModalities;
  const efforts = Array.isArray(source.supportedEfforts) && source.supportedEfforts.length
    ? source.supportedEfforts
    : base.supportedEfforts;
  const safeModalities = modalities.length ? modalities : ["text"];
  const safeEfforts = efforts.length ? efforts : EFFORT_OPTIONS;
  return {
    contextWindow: Number(source.contextWindow) > 0 ? Number(source.contextWindow) : base.contextWindow,
    maxOutputTokens: Number(source.maxOutputTokens) > 0 ? Number(source.maxOutputTokens) : base.maxOutputTokens,
    inputModalities: safeModalities,
    supportedEfforts: safeEfforts,
    defaultEffort: source.defaultEffort || base.defaultEffort,
    notes: source.notes !== undefined ? String(source.notes) : base.notes,
    source: base.source,
  };
}

function profileFromModelObject(item) {
  if (!item || typeof item !== "object") return {};
  const out = {};
  const ctx = item.context_window || item.context_length || item.max_context_length || item.contextWindow;
  if (Number(ctx) > 0) out.contextWindow = Number(ctx);
  const modalities = item.input_modalities || item.modalities || item.inputModalities;
  if (Array.isArray(modalities)) {
    const flattened = modalities.map((m) => (typeof m === "string" ? m : m && m.type)).filter(Boolean);
    const mapped = flattened
      .map((m) => {
        const s = String(m).toLowerCase();
        if (s.includes("image") || s.includes("vision")) return "image";
        if (s.includes("audio")) return "audio";
        if (s.includes("file") || s.includes("pdf")) return "file";
        if (s.includes("text")) return "text";
        return "";
      })
      .filter(Boolean);
    if (mapped.length) out.inputModalities = [...new Set(mapped)];
  }
  const efforts = item.supported_reasoning_levels || item.reasoning_efforts || item.supportedEfforts;
  if (Array.isArray(efforts)) {
    const flat = efforts.map((e) => (typeof e === "string" ? e : e && e.effort)).filter(Boolean);
    if (flat.length) out.supportedEfforts = flat;
  }
  return out;
}

async function listModels(config) {
  const url = joinUrl(config.endpoint, "models");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: buildAuthHeaders(config.apiKey),
      signal: controller.signal,
    });
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(`端点返回非 JSON（HTTP ${res.status}）: ${text.slice(0, 160)}`);
    }
    if (!res.ok) {
      const msg = data && (data.error?.message || data.message || data.error);
      throw new Error(`获取模型失败 HTTP ${res.status}${msg ? `: ${msg}` : ""}`);
    }
    const list = Array.isArray(data?.data)
      ? data.data
      : Array.isArray(data?.models)
        ? data.models
        : Array.isArray(data)
          ? data
          : [];
    const models = list
      .map((item) => {
        const id = item && (item.id || item.model || item.name);
        if (!id) return null;
        const hint = catalogHints().get(id);
        return {
          id,
          ownedBy: item.owned_by || item.ownedBy || "",
          raw: item,
          hint: hint || null,
          inferred: profileFromModelObject(item),
        };
      })
      .filter(Boolean);
    return { models };
  } finally {
    clearTimeout(timer);
  }
}

function convertInputMessages(messages, wireApi) {
  const out = [];
  for (const message of messages || []) {
    if (!message) continue;
    if (wireApi !== "chat" && (message.type === "function_call" || message.type === "function_call_output")) {
      out.push(message);
      continue;
    }
    const role = message.role === "assistant" ? "assistant" : "user";
    const content = message.content;
    if (wireApi === "chat") {
      if (typeof content === "string") {
        out.push({ role, content });
      } else if (Array.isArray(content)) {
        const parts = [];
        for (const part of content) {
          if (!part) continue;
          if (part.type === "text") parts.push({ type: "text", text: String(part.text || "") });
          else if (part.type === "image") {
            parts.push({
              type: "image_url",
              image_url: { url: part.dataUrl || part.image_url || part.url || "" },
            });
          }
        }
        out.push({ role, content: parts });
      }
      continue;
    }
    if (typeof content === "string") {
      out.push({ role, content });
    } else if (Array.isArray(content)) {
      const parts = [];
      for (const part of content) {
        if (!part) continue;
        if (part.type === "text") {
          parts.push({ type: role === "assistant" ? "output_text" : "input_text", text: String(part.text || "") });
        } else if (part.type === "image") {
          parts.push({ type: "input_image", image_url: part.dataUrl || part.image_url || part.url || "" });
        }
      }
      out.push({ role, content: parts });
    } else {
      out.push({ role, content: "" });
    }
  }
  return out;
}

function buildRequestPayload(config, { messages, systemPrompt, model, profile, wireApi, tools }) {
  const effectiveProfile = profile || normalizeProfile(null, model);
  const enableTools = Boolean(tools && tools.responses && tools.responses.length) && config.tools !== false;
  if (wireApi === "chat") {
    const finalMessages = [];
    if (systemPrompt) finalMessages.push({ role: "system", content: systemPrompt });
    finalMessages.push(...convertInputMessages(messages, "chat"));
    const payload = {
      model,
      messages: finalMessages,
      stream: Boolean(config.stream) && config.toolsStream !== false,
      temperature: config.temperature,
      max_tokens: config.maxOutputTokens,
    };
    if (payload.stream) payload.stream_options = { include_usage: true };
    if (config.effort && config.effort !== "off") payload.reasoning_effort = config.effort;
    if (enableTools && tools.chat) payload.tools = tools.chat;
    return payload;
  }

  const payload = {
    model,
    input: convertInputMessages(messages, "responses"),
    stream: Boolean(config.stream) && config.toolsStream !== false,
    max_output_tokens: config.maxOutputTokens,
  };
  if (systemPrompt) payload.instructions = systemPrompt;
  if (config.effort && config.effort !== "off") {
    payload.reasoning = {
      effort: config.effort,
      summary: config.reasoningSummary || "auto",
    };
  }
  if (enableTools && tools.responses) payload.tools = tools.responses;
  return payload;
}

function normalizeResponsesToolCalls(output) {
  const calls = [];
  if (!Array.isArray(output)) return calls;
  for (const item of output) {
    if (!item || item.type !== "function_call") continue;
    calls.push({
      id: item.call_id || item.id || `call_${calls.length}`,
      name: item.name || "",
      arguments: typeof item.arguments === "string"
        ? item.arguments
        : JSON.stringify(item.arguments || {}),
    });
  }
  return calls;
}

function extractResponsesResult(obj) {
  let text = "";
  let reasoning = "";
  const calls = [];
  if (obj && typeof obj === "object") {
    if (Array.isArray(obj.output)) {
      for (const item of obj.output) {
        if (!item) continue;
        if (item.type === "reasoning") {
          for (const s of Array.isArray(item.summary) ? item.summary : []) {
            if (s && s.type === "summary_text" && s.text) reasoning += s.text;
          }
          for (const c of Array.isArray(item.content) ? item.content : []) {
            if (c && c.type === "reasoning_text" && c.text) reasoning += c.text;
          }
        } else if (item.type === "message" && Array.isArray(item.content)) {
          for (const c of item.content) {
            if (c && c.type === "output_text" && c.text) text += c.text;
          }
        } else if (item.type === "function_call") {
          calls.push({
            id: item.call_id || item.id || `call_${calls.length}`,
            name: item.name || "",
            arguments: typeof item.arguments === "string"
              ? item.arguments
              : JSON.stringify(item.arguments || {}),
          });
        }
      }
    }
    if (!text && typeof obj.output_text === "string") text = obj.output_text;
    if (!text && typeof obj.text === "string") text = obj.text;
  }
  return { text, reasoning, toolCalls: calls, usage: obj?.usage || null };
}

function extractChatResult(obj) {
  const message = obj?.choices?.[0]?.message || {};
  const calls = [];
  for (const call of Array.isArray(message.tool_calls) ? message.tool_calls : []) {
    calls.push({
      id: call.id || `call_${calls.length}`,
      name: call.function?.name || call.name || "",
      arguments: typeof call.function?.arguments === "string"
        ? call.function.arguments
        : JSON.stringify(call.function?.arguments || {}),
    });
  }
  return {
    text: typeof message.content === "string" ? message.content : "",
    reasoning: message.reasoning_content || message.reasoning || "",
    toolCalls: calls,
    usage: obj?.usage || null,
  };
}

async function streamResponse({ url, apiKey, payload, signal, onEvent }) {
  const res = await fetch(url, {
    method: "POST",
    headers: buildAuthHeaders(apiKey),
    body: JSON.stringify(payload),
    signal,
  });
  const contentType = res.headers.get("content-type") || "";
  if (!res.ok) {
    let detail = "";
    try {
      const text = await res.text();
      try {
        const parsed = JSON.parse(text);
        detail = parsed?.error?.message || parsed?.message || text;
      } catch {
        detail = text;
      }
    } catch {
      // ignore
    }
    throw new Error(`HTTP ${res.status}${detail ? `: ${String(detail).slice(0, 400)}` : ""}`);
  }

  let finalResult = null;

  if (!payload.stream || !res.body || !contentType.includes("text/event-stream")) {
    const raw = await res.text();
    let obj;
    try {
      obj = JSON.parse(raw);
    } catch {
      const result = { text: raw, reasoning: "", toolCalls: [], usage: null };
      if (raw.trim()) onEvent({ type: "text", delta: raw });
      return result;
    }
    if (obj.error) {
      throw new Error(obj.error.message || JSON.stringify(obj.error).slice(0, 300));
    }
    if (Array.isArray(obj.choices)) {
      finalResult = extractChatResult(obj);
    } else {
      finalResult = extractResponsesResult(obj);
    }
    if (finalResult.reasoning) onEvent({ type: "reasoning", delta: finalResult.reasoning });
    if (finalResult.text) onEvent({ type: "text", delta: finalResult.text });
    if (finalResult.toolCalls.length) onEvent({ type: "toolCalls", toolCalls: finalResult.toolCalls });
    if (finalResult.usage) onEvent({ type: "usage", usage: finalResult.usage });
    return finalResult;
  }

  const decoder = new TextDecoder("utf-8");
  const reader = res.body.getReader();
  const state = { done: false, text: "", reasoning: "", usage: null, toolCalls: [], finishReason: null };
  const chatToolAcc = new Map();
  const fnCalls = new Map();

  const emitDelta = (kind, delta) => {
    if (!delta) return;
    if (kind === "text") state.text += delta;
    else state.reasoning += delta;
    onEvent({ type: kind, delta });
  };

  const handleLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("event:")) return;
    if (!trimmed.startsWith("data:")) return;
    const data = trimmed.slice(5).trim();
    if (!data) return;
    if (data === "[DONE]") {
      state.done = true;
      return;
    }
    let obj;
    try {
      obj = JSON.parse(data);
    } catch {
      return;
    }
    const type = obj.type || "";
    if (type === "response.output_text.delta" || type === "response.text.delta") {
      if (typeof obj.delta === "string") emitDelta("text", obj.delta);
      return;
    }
    if (
      type === "response.reasoning_summary_text.delta" ||
      type === "response.reasoning_text.delta" ||
      type === "response.reasoning.delta"
    ) {
      if (typeof obj.delta === "string") emitDelta("reasoning", obj.delta);
      return;
    }
    if (type === "response.output_item.added" && obj.item?.type === "function_call") {
      const key = obj.item.id || obj.item.call_id || `fc_${fnCalls.size}`;
      fnCalls.set(key, {
        id: obj.item.call_id || obj.item.id || key,
        name: obj.item.name || "",
        arguments: typeof obj.item.arguments === "string" ? obj.item.arguments : "",
      });
      return;
    }
    if (type === "response.output_item.done" && obj.item?.type === "function_call") {
      const key = obj.item.id || obj.item.call_id;
      const prev = fnCalls.get(key) || {};
      fnCalls.set(key, {
        id: obj.item.call_id || prev.id || key,
        name: obj.item.name || prev.name || "",
        arguments:
          typeof obj.item.arguments === "string"
            ? obj.item.arguments
            : prev.arguments || "",
      });
      return;
    }
    if (type === "response.function_call_arguments.delta") {
      const entry = fnCalls.get(obj.item_id);
      if (entry && typeof obj.delta === "string") entry.arguments += obj.delta;
      return;
    }
    if (type === "response.function_call_arguments.done") {
      const entry = fnCalls.get(obj.item_id);
      if (entry && typeof obj.arguments === "string") entry.arguments = obj.arguments;
      return;
    }
    if (type === "response.completed") {
      const result = extractResponsesResult(obj.response);
      if (result.text && !state.text) emitDelta("text", result.text);
      if (result.reasoning && !state.reasoning) emitDelta("reasoning", result.reasoning);
      const streamedCalls = [...fnCalls.values()].filter((c) => c && c.name);
      const calls = result.toolCalls.length ? result.toolCalls : streamedCalls;
      if (calls.length) {
        state.toolCalls = calls;
        onEvent({ type: "toolCalls", toolCalls: calls });
      }
      if (result.usage) {
        state.usage = result.usage;
        onEvent({ type: "usage", usage: result.usage });
      }
      state.done = true;
      return;
    }
    if (type === "response.failed" || type === "error") {
      const message = obj.error?.message || obj.message || obj.response?.error?.message || "响应失败";
      onEvent({ type: "error", error: message });
      state.done = true;
      return;
    }
    if (obj.object === "chat.completion.chunk" || Array.isArray(obj.choices)) {
      const choice = obj.choices && obj.choices[0];
      if (choice) {
        const delta = choice.delta || {};
        if (typeof delta.content === "string" && delta.content) emitDelta("text", delta.content);
        const r = delta.reasoning_content || delta.reasoning || "";
        if (typeof r === "string" && r) emitDelta("reasoning", r);
        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index ?? 0;
            const current = chatToolAcc.get(idx) || { id: "", name: "", arguments: "" };
            if (tc.id) current.id = tc.id;
            if (tc.function?.name) current.name += tc.function.name;
            if (typeof tc.function?.arguments === "string") current.arguments += tc.function.arguments;
            chatToolAcc.set(idx, current);
          }
        }
        if (choice.finish_reason) state.finishReason = choice.finish_reason;
      }
      if (obj.usage) {
        state.usage = obj.usage;
        onEvent({ type: "usage", usage: obj.usage });
      }
      return;
    }
    if (!type && typeof obj.delta === "string") {
      emitDelta("text", obj.delta);
      return;
    }
    if (!type && typeof obj.output_text === "string" && obj.output_text && !obj.choices) {
      emitDelta("text", obj.output_text);
    }
    if (obj.error) {
      const message = obj.error.message || obj.error || "端点返回错误";
      onEvent({ type: "error", error: String(message) });
      state.done = true;
    }
  };

  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 1);
      handleLine(line);
    }
    if (state.done) {
      try {
        await reader.cancel();
      } catch {
        // ignore
      }
      break;
    }
  }
  if (buffer.trim() && !state.done) handleLine(buffer);

  if (chatToolAcc.size) {
    state.toolCalls = [...chatToolAcc.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, call], i) => ({
        id: call.id || `call_${i}`,
        name: call.name || "",
        arguments: call.arguments || "{}",
      }));
    onEvent({ type: "toolCalls", toolCalls: state.toolCalls });
  }

  return {
    text: state.text,
    reasoning: state.reasoning,
    toolCalls: state.toolCalls,
    usage: state.usage,
  };
}

async function chatCompletion({
  config,
  messages,
  systemPrompt,
  model,
  profile,
  tools,
  signal,
  onEvent,
}) {
  const wireApi = config.wireApi === "chat" ? "chat" : "responses";
  const url = joinUrl(config.endpoint, wireApi === "chat" ? "chat/completions" : "responses");
  const payload = buildRequestPayload(config, {
    messages,
    systemPrompt,
    model: model || config.model,
    profile,
    wireApi,
    tools,
  });
  try {
    const result = await streamResponse({ url, apiKey: config.apiKey, payload, signal, onEvent });
    return { ...result, wireApi, url };
  } catch (err) {
    if (err && err.name === "AbortError") throw err;
    const looksUnsupported =
      config.wireApi === "responses" &&
      /HTTP (400|404|405|422|501)/.test(String(err.message || "")) &&
      /(responses|unknown|not found|unsupported|invalid url|no route)/i.test(String(err.message || ""));
    if (!looksUnsupported) throw err;
    const fallbackPayload = buildRequestPayload(config, {
      messages,
      systemPrompt,
      model: model || config.model,
      profile,
      wireApi: "chat",
      tools,
    });
    const fallbackUrl = joinUrl(config.endpoint, "chat/completions");
    const result = await streamResponse({
      url: fallbackUrl,
      apiKey: config.apiKey,
      payload: fallbackPayload,
      signal,
      onEvent,
    });
    return { ...result, wireApi: "chat", url: fallbackUrl, fallback: true };
  }
}

module.exports = {
  EFFORT_OPTIONS,
  MODALITY_OPTIONS,
  catalogHints,
  inferDefaultProfile,
  normalizeProfile,
  profileFromModelObject,
  listModels,
  buildRequestPayload,
  chatCompletion,
};
