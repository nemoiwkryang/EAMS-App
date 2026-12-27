"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const configStore = require("./config");
const context = require("./context");
const providers = require("./providers");
const tools = require("./tools");

const MAX_TOOL_ROUNDS = 8;

class AiService {
  constructor({ userDataDir, broadcast, getWorkspace }) {
    this.userDataDir = userDataDir;
    this.broadcast = broadcast || (() => {});
    this.getWorkspace = typeof getWorkspace === "function" ? getWorkspace : async () => ({ ok: false, error: "未连接工作区" });
    this.controllers = new Map();
  }

  getConfig() {
    return configStore.publicConfig(configStore.loadConfig(this.userDataDir));
  }

  saveConfig(patch) {
    const merged = configStore.mergedConfigWithSecrets(this.userDataDir, patch || {});
    configStore.saveConfig(this.userDataDir, merged);
    const pub = configStore.publicConfig(merged);
    this.broadcast("ai:config", pub);
    return pub;
  }

  resetConfig() {
    const saved = configStore.saveConfig(this.userDataDir, configStore.normalizeConfig({}));
    const pub = configStore.publicConfig(saved);
    this.broadcast("ai:config", pub);
    return pub;
  }

  modelProfile(config, modelId) {
    const id = modelId || config.model;
    const saved = config.modelProfiles?.[id] || null;
    return providers.normalizeProfile(saved, id);
  }

  async listModels(override = {}) {
    const current = configStore.loadConfig(this.userDataDir);
    const cfg = {
      ...current,
      endpoint: configStore.normalizeEndpoint(override.endpoint || current.endpoint),
      apiKey: override.apiKey !== undefined ? String(override.apiKey || "") : current.apiKey,
    };
    const { models } = await providers.listModels(cfg);
    const profiles = {};
    for (const model of models) {
      const saved = cfg.modelProfiles?.[model.id] || {};
      const profile = providers.normalizeProfile(
        {
          ...(model.inferred || {}),
          ...(model.hint
            ? {
                contextWindow: model.hint.contextWindow,
                inputModalities: model.hint.inputModalities,
                supportedEfforts: model.hint.reasoningEfforts?.length ? model.hint.reasoningEfforts : undefined,
                defaultEffort: model.hint.defaultEffort,
              }
            : {}),
          ...saved,
        },
        model.id
      );
      profiles[model.id] = profile;
    }
    return {
      ok: true,
      models: models.map((m) => ({
        id: m.id,
        ownedBy: m.ownedBy,
        profile: profiles[m.id],
        hasCatalogHint: Boolean(m.hint),
      })),
    };
  }

  async buildSystemPrompt(config, extraContext = "") {
    const built = await context.buildContext(config.context, { getWorkspace: this.getWorkspace });
    const parts = [config.systemPrompt || ""];
    const profile = this.modelProfile(config, config.model);
    const nowBj = new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai",
      dateStyle: "full",
      timeStyle: "short",
    }).format(new Date());
    parts.push(
      `# 运行信息\n当前北京时间：${nowBj}\n当前模型：${config.model}\n模型上下文窗口（用户配置）：${profile.contextWindow} tokens\n模型模态能力（用户配置）：${(profile.inputModalities || []).join(", ") || "text"}`
    );
    if (built.text) parts.push(built.text);
    if (extraContext) parts.push(`# 附加上下文\n${extraContext}`);
    return { systemPrompt: parts.join("\n\n"), contextStatus: built.status };
  }

  async chat(payload, onEvent) {
    const requestId = payload.requestId || crypto.randomUUID();
    const config = configStore.loadConfig(this.userDataDir);
    const model = payload.model || config.model;
    const profile = payload.profile
      ? providers.normalizeProfile(payload.profile, model)
      : this.modelProfile(config, model);
    const effort = payload.effort || profile.defaultEffort || config.effort;
    const runtimeConfig = {
      ...config,
      model,
      effort,
      wireApi: payload.wireApi || config.wireApi,
      stream: payload.stream !== undefined ? Boolean(payload.stream) : config.stream,
    };
    if (payload.endpoint) runtimeConfig.endpoint = configStore.normalizeEndpoint(payload.endpoint);
    if (payload.apiKey !== undefined) runtimeConfig.apiKey = String(payload.apiKey || "");
    if (payload.systemPrompt !== undefined) runtimeConfig.systemPrompt = String(payload.systemPrompt || "");
    if (Array.isArray(payload.messages)) {
      // messages come from the UI; trim to the most recent exchanges
      runtimeConfig._messages = payload.messages.slice(-30);
    }

    const controller = new AbortController();
    this.controllers.set(requestId, controller);
    const emit = (event) => {
      try {
        onEvent({ ...event, requestId });
      } catch {
        // ignore renderer teardown errors
      }
    };

    try {
      emit({ type: "start", model, wireApi: runtimeConfig.wireApi });
      const { systemPrompt, contextStatus } = await this.buildSystemPrompt(
        runtimeConfig,
        payload.extraContext || ""
      );
      emit({ type: "context", status: contextStatus });

      const conversation = [...(runtimeConfig._messages || [])];
      let finalUsage = null;
      let finalText = "";
      let finalReasoning = "";
      let fallbackNote = "";

      let exhaustedToolRounds = false;
      for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
        const roundTextParts = [];
        const roundReasoningParts = [];
        let roundToolCalls = [];

        const result = await providers.chatCompletion({
          config: runtimeConfig,
          messages: conversation,
          systemPrompt,
          model,
          profile,
          tools: {
            responses: tools.responsesTools(),
            chat: tools.chatTools(),
          },
          signal: controller.signal,
          onEvent: (event) => {
            if (event.type === "text") roundTextParts.push(event.delta);
            else if (event.type === "reasoning") roundReasoningParts.push(event.delta);
            else if (event.type === "toolCalls") roundToolCalls = event.toolCalls;
            else if (event.type === "usage") finalUsage = event.usage;
            emit(event);
          },
        });

        if (result.fallback) fallbackNote = "默认 Responses API 不可用，已自动回退到 Chat Completions";
        const roundText = result.text || roundTextParts.join("");
        const roundReasoning = result.reasoning || roundReasoningParts.join("");
        if (roundToolCalls.length === 0 && Array.isArray(result.toolCalls)) {
          roundToolCalls = result.toolCalls;
        }
        finalText = roundText;
        finalReasoning = roundReasoning;
        finalUsage = result.usage || finalUsage;

        if (!roundToolCalls.length) {
          break;
        }
        if (round === MAX_TOOL_ROUNDS - 1) {
          exhaustedToolRounds = true;
        }

        // Append assistant turn + execute each tool call, then continue.
        const wire = result.wireApi || runtimeConfig.wireApi;
        if (wire === "chat") {
          conversation.push({
            role: "assistant",
            content: roundText || null,
            tool_calls: roundToolCalls.map((call) => ({
              id: call.id,
              type: "function",
              function: { name: call.name, arguments: call.arguments },
            })),
          });
          for (const call of roundToolCalls) {
            emit({ type: "tool", status: "start", name: call.name, callId: call.id, args: call.arguments });
            let args = {};
            try {
              args = JSON.parse(call.arguments || "{}");
            } catch {
              args = {};
            }
            const output = await tools.executeTool(call.name, args, { getWorkspace: this.getWorkspace });
            const textOut = output.ok ? output.text || JSON.stringify(output) : `ERROR: ${output.error}`;
            emit({
              type: "tool",
              status: "done",
              name: call.name,
              callId: call.id,
              ok: Boolean(output.ok),
              error: output.error || "",
            });
            conversation.push({
              role: "tool",
              tool_call_id: call.id,
              name: call.name,
              content: String(textOut).slice(0, 20000),
            });
          }
        } else {
          if (roundText) conversation.push({ role: "assistant", content: roundText });
          for (const call of roundToolCalls) {
            emit({ type: "tool", status: "start", name: call.name, callId: call.id, args: call.arguments });
            let args = {};
            try {
              args = JSON.parse(call.arguments || "{}");
            } catch {
              args = {};
            }
            const output = await tools.executeTool(call.name, args, { getWorkspace: this.getWorkspace });
            const textOut = output.ok ? output.text || JSON.stringify(output) : `ERROR: ${output.error}`;
            emit({
              type: "tool",
              status: "done",
              name: call.name,
              callId: call.id,
              ok: Boolean(output.ok),
              error: output.error || "",
            });
            conversation.push({
              type: "function_call",
              call_id: call.id,
              name: call.name,
              arguments: call.arguments || "{}",
            });
            conversation.push({
              type: "function_call_output",
              call_id: call.id,
              output: String(textOut).slice(0, 20000),
            });
          }
        }
      }

      if (exhaustedToolRounds && !finalText.trim()) {
        const roundTextParts = [];
        const roundReasoningParts = [];
        const synthResult = await providers.chatCompletion({
          config: runtimeConfig,
          messages: [
            ...conversation,
            {
              role: "user",
              content: "工具调用已达到上限，请不要再请求工具，直接基于已获取的上下文和工具结果给出清晰、完整的最终回答。",
            },
          ],
          systemPrompt,
          model,
          profile,
          tools: { responses: [], chat: [] },
          signal: controller.signal,
          onEvent: (event) => {
            if (event.type === "text") roundTextParts.push(event.delta);
            else if (event.type === "reasoning") roundReasoningParts.push(event.delta);
            else if (event.type === "usage") finalUsage = event.usage;
            emit(event);
          },
        });
        finalText = synthResult.text || roundTextParts.join("") || finalText;
        finalReasoning = synthResult.reasoning || roundReasoningParts.join("") || finalReasoning;
        finalUsage = synthResult.usage || finalUsage;
      }

      if (!finalText.trim() && finalReasoning.trim()) {
        finalText = "*(本次推理过程已耗尽 Max Output Tokens 上限，未能输出正文。请在右上角 `⚙` 调高 Max Output Tokens（如 65536）或降低 Reasoning Effort 后重试。)*";
      }

      emit({
        type: "done",
        text: finalText,
        reasoning: finalReasoning,
        usage: finalUsage,
        fallbackNote,
        contextStatus,
      });
      return {
        ok: true,
        requestId,
        text: finalText,
        reasoning: finalReasoning,
        usage: finalUsage,
        fallbackNote,
        contextStatus,
      };
    } catch (err) {
      if (err && err.name === "AbortError") {
        emit({ type: "aborted", requestId });
        return { ok: false, aborted: true, requestId };
      }
      const message = err?.message || String(err);
      emit({ type: "error", error: message, requestId });
      return { ok: false, error: message, requestId };
    } finally {
      this.controllers.delete(requestId);
    }
  }

  abort(requestId) {
    const controller = this.controllers.get(requestId);
    if (controller) {
      controller.abort();
      this.controllers.delete(requestId);
      return true;
    }
    return false;
  }

  abortAll() {
    for (const controller of this.controllers.values()) {
      try {
        controller.abort();
      } catch {
        // ignore
      }
    }
    this.controllers.clear();
  }

  getContextPreview() {
    const config = configStore.loadConfig(this.userDataDir);
    return context.buildContext(config.context, { getWorkspace: this.getWorkspace });
  }

  async runTool(name, args) {
    return tools.executeTool(name, args || {}, { getWorkspace: this.getWorkspace });
  }
}

module.exports = { AiService };
