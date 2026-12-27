(() => {
  "use strict";

  const ai = window.betterEamsAi;
  if (!ai) return;

  const EFFORT_FALLBACK = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

  const el = {
    sidebar: document.getElementById("ai-sidebar"),
    resize: document.getElementById("ai-resize-handle"),
    toggle: document.getElementById("btn-ai-toggle"),
    toggleLabel: document.getElementById("ai-toggle-label"),
    close: document.getElementById("btn-ai-close"),
    newChat: document.getElementById("btn-ai-new"),
    settingsBtn: document.getElementById("btn-ai-settings"),
    modelBadge: document.getElementById("ai-model-badge"),
    contextBar: document.getElementById("ai-context-bar"),
    ctxWorkspace: document.getElementById("ctx-workspace"),
    ctxAgenda: document.getElementById("ctx-agenda"),
    ctxCurriculum: document.getElementById("ctx-curriculum"),
    ctxPlan: document.getElementById("ctx-plan"),
    ctxStatus: document.getElementById("ai-context-status"),
    messages: document.getElementById("ai-messages"),
    empty: document.getElementById("ai-empty"),
    toolbarStatus: document.getElementById("ai-toolbar-status"),
    inputForm: document.getElementById("ai-input-form"),
    input: document.getElementById("ai-input"),
    sendBtn: document.getElementById("btn-ai-send"),
    stopBtn: document.getElementById("btn-ai-stop"),
    imageInput: document.getElementById("ai-image-input"),
    attachments: document.getElementById("ai-attachments"),
    modal: document.getElementById("ai-settings-modal"),
    modalClose: document.getElementById("btn-ai-settings-close"),
    modalCancel: document.getElementById("btn-ai-settings-cancel"),
    modalSave: document.getElementById("btn-ai-settings-save"),
    modalReset: document.getElementById("btn-ai-reset"),
    cfgEndpoint: document.getElementById("cfg-endpoint"),
    cfgApiKey: document.getElementById("cfg-apikey"),
    cfgWire: document.getElementById("cfg-wire"),
    cfgModel: document.getElementById("cfg-model"),
    cfgModelList: document.getElementById("cfg-model-list"),
    cfgEffort: document.getElementById("cfg-effort"),
    cfgSummary: document.getElementById("cfg-summary"),
    cfgTemp: document.getElementById("cfg-temp"),
    cfgMaxOut: document.getElementById("cfg-maxout"),
    cfgStream: document.getElementById("cfg-stream"),
    cfgSystem: document.getElementById("cfg-system"),
    getModelsBtn: document.getElementById("btn-get-models"),
    modelsStatus: document.getElementById("models-status"),
    profContext: document.getElementById("prof-context"),
    profMaxOut: document.getElementById("prof-maxout"),
    profModalities: document.getElementById("prof-modalities"),
    profEfforts: document.getElementById("prof-efforts"),
    profNotes: document.getElementById("prof-notes"),
  };

  const state = {
    config: null,
    messages: [], // {role, content, reasoning, toolNotes, meta}
    pendingAttachments: [], // {name, dataUrl}
    busy: false,
    activeRequestId: null,
    modelProfiles: {}, // id -> profile in modal
    modalDraft: null,
    sidebarWidth: 420,
  };

  function escapeHtml(text) {
    return String(text == null ? "" : text).replace(/[&<>"']/g, (ch) => {
      switch (ch) {
        case "&": return "&amp;";
        case "<": return "&lt;";
        case ">": return "&gt;";
        case '"': return "&quot;";
        default: return "&#39;";
      }
    });
  }

  function safeHref(raw) {
    const s = String(raw || "").trim();
    return /^https?:\/\//i.test(s) ? s : "";
  }

  function renderInline(text) {
    const codeSlots = [];
    let out = escapeHtml(text);
    out = out.replace(/`([^`]+)`/g, (_m, code) => {
      const idx = codeSlots.length;
      codeSlots.push(`<code>${code}</code>`);
      return `\u0000CODE${idx}\u0000`;
    });
    out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label, url) => {
      const href = safeHref(url.replace(/&amp;/g, "&"));
      if (!href) return match;
      return `<a href="${escapeHtml(href)}" data-external-link="1" title="${escapeHtml(href)}">${label}</a>`;
    });
    out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    out = out.replace(/__([^_]+)__/g, "<strong>$1</strong>");
    out = out.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
    out = out.replace(/~~([^~]+)~~/g, "<del>$1</del>");
    out = out.replace(/\u0000CODE(\d+)\u0000/g, (_m, idx) => codeSlots[Number(idx)] || "");
    return out;
  }

  function renderListItems(items, ordered) {
    const tag = ordered ? "ol" : "ul";
    return (
      `<${tag}>` +
      items
        .map((item) => {
          const nested = item.nested && item.nested.length ? renderMarkdown(item.nested.join("\n")) : "";
          return `<li>${renderInline(item.text)}${nested}</li>`;
        })
        .join("") +
      `</${tag}>`
    );
  }

  function renderMarkdown(src) {
    const text = String(src || "").replace(/\r\n?/g, "\n");
    const lines = text.split("\n");
    const html = [];
    const isBlank = (l) => !l.trim();
    const isTableSep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(l);
    const isHr = (l) => /^\s*([-*_])\s*(\1\s*){2,}$/.test(l);
    const isBlockStart = (l) =>
      /^\s*(#{1,6}\s|```|>|([-*+]|\d+[.)])\s+)/.test(l) || isHr(l);
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (/^\s*```/.test(line)) {
        const lang = line.replace(/^\s*```/, "").trim();
        i += 1;
        const buf = [];
        while (i < lines.length && !/^\s*```/.test(lines[i])) {
          buf.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) i += 1;
        html.push(
          `<pre><code${lang ? ` data-lang="${escapeHtml(lang)}"` : ""}>${escapeHtml(buf.join("\n"))}</code></pre>`
        );
        continue;
      }
      if (isBlank(line)) {
        i += 1;
        continue;
      }
      if (isHr(line)) {
        html.push("<hr />");
        i += 1;
        continue;
      }
      const heading = line.match(/^\s*(#{1,6})\s+(.*)$/);
      if (heading) {
        const level = heading[1].length;
        html.push(`<h${level}>${renderInline(heading[2].trim())}</h${level}>`);
        i += 1;
        continue;
      }
      if (line.includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        const splitRow = (row) =>
          row
            .trim()
            .replace(/^\|/, "")
            .replace(/\|$/, "")
            .split("|")
            .map((c) => c.trim());
        const headerCells = splitRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes("|") && !isBlank(lines[i]) && !isTableSep(lines[i])) {
          rows.push(splitRow(lines[i]));
          i += 1;
        }
        const head = `<tr>${headerCells.map((c) => `<th>${renderInline(c)}</th>`).join("")}</tr>`;
        const body = rows
          .map((r) => `<tr>${r.map((c) => `<td>${renderInline(c)}</td>`).join("")}</tr>`)
          .join("");
        html.push(`<div class="ai-table-wrap"><table><thead>${head}</thead><tbody>${body}</tbody></table></div>`);
        continue;
      }
      if (/^\s*>\s?/.test(line)) {
        const buf = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          buf.push(lines[i].replace(/^\s*>\s?/, ""));
          i += 1;
        }
        html.push(`<blockquote>${renderMarkdown(buf.join("\n"))}</blockquote>`);
        continue;
      }
      const listMatch = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
      if (listMatch) {
        const ordered = /\d/.test(listMatch[2]);
        const baseIndent = listMatch[1].length;
        const items = [];
        while (i < lines.length) {
          const m = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
          if (!m) {
            if (!isBlank(lines[i]) && /^\s+/.test(lines[i]) && items.length) {
              const last = items[items.length - 1];
              if (last.nested.length) last.nested[last.nested.length - 1] += ` ${lines[i].trim()}`;
              else last.text += ` ${lines[i].trim()}`;
              i += 1;
              continue;
            }
            break;
          }
          const indent = m[1].length;
          if (indent < baseIndent) break;
          if (indent > baseIndent) {
            if (!items.length) break;
            const stripped = lines[i].replace(new RegExp(`^\\s{0,${baseIndent}}`), "");
            items[items.length - 1].nested.push(stripped);
            i += 1;
            continue;
          }
          items.push({ text: m[3], nested: [] });
          i += 1;
        }
        html.push(renderListItems(items, ordered));
        continue;
      }
      const buf = [];
      while (
        i < lines.length &&
        !isBlank(lines[i]) &&
        !isBlockStart(lines[i]) &&
        !(lines[i].includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1]))
      ) {
        buf.push(lines[i]);
        i += 1;
      }
      if (!buf.length) {
        buf.push(lines[i]);
        i += 1;
      }
      html.push(`<p>${renderInline(buf.join("\n")).replace(/\n/g, "<br />")}</p>`);
    }
    return html.join("\n");
  }

  function nowLabel() {
    return new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  }

  function scrollToBottom() {
    el.messages.scrollTop = el.messages.scrollHeight;
  }

  function setToolbarStatus(text) {
    if (!text) {
      el.toolbarStatus.hidden = true;
      el.toolbarStatus.textContent = "";
      return;
    }
    el.toolbarStatus.hidden = false;
    el.toolbarStatus.textContent = text;
  }

  function renderModelBadge() {
    if (!state.config) return;
    const cfg = state.config;
    const model = cfg.model || "未设置模型";
    const effort = cfg.effort ? ` · ${cfg.effort}` : "";
    const wire = cfg.wireApi === "chat" ? "chat" : "responses";
    el.modelBadge.textContent = `${model}${effort} · ${wire}`;
    el.modelBadge.title = `${model} | ${wire} | ${cfg.endpoint || ""}`;
  }

  function renderContextBar() {
    if (!state.config) return;
    if (el.ctxWorkspace) el.ctxWorkspace.checked = state.config.context?.workspace !== false;
    el.ctxAgenda.checked = Boolean(state.config.context?.agenda);
    el.ctxCurriculum.checked = Boolean(state.config.context?.curriculum);
    el.ctxPlan.checked = Boolean(state.config.context?.planAudit);
  }

  function formatContextStatus(status) {
    if (!status) return "";
    const parts = [];
    if (status.workspace && !status.workspace.skipped) {
      if (status.workspace.ok) {
        const sc = status.workspace.stagedCount || 0;
        const ac = status.workspace.appliedCount || 0;
        parts.push(`暂存${sc}/已选${ac}`);
      } else {
        parts.push("暂存✗");
      }
    }
    if (status.planAudit && !status.planAudit.skipped) {
      parts.push(`计划${status.planAudit.ok ? "✓" : "✗"}`);
    }
    if (status.curriculum && !status.curriculum.skipped) {
      parts.push(`方案${status.curriculum.ok ? "✓" : "✗"}`);
    }
    if (status.agenda && !status.agenda.skipped) {
      parts.push(`日程${status.agenda.ok ? "✓" : "✗"}`);
    }
    return parts.join(" ");
  }

  function renderSidebarVisibility() {
    const open = Boolean(state.config?.sidebar?.open);
    el.sidebar.hidden = !open;
    if (state.config?.sidebar?.width) {
      state.sidebarWidth = state.config.sidebar.width;
    }
    el.sidebar.style.width = `${state.sidebarWidth}px`;
    el.toggle.classList.toggle("is-open", open);
    el.toggleLabel.textContent = open ? "收起 AI" : "AI 侧栏";
  }

  function roleLabel(role) {
    if (role === "user") return "我";
    if (role === "assistant") return "AI";
    return "系统";
  }

  function renderMessages() {
    const hasMessages = state.messages.length > 0;
    el.empty.hidden = hasMessages;
    for (const node of [...el.messages.querySelectorAll(".ai-msg")]) node.remove();

    for (const msg of state.messages) {
      const wrap = document.createElement("div");
      wrap.className = `ai-msg ${msg.role}`;

      const role = document.createElement("div");
      role.className = "ai-role";
      role.textContent = `${roleLabel(msg.role)}${msg.meta ? ` · ${msg.meta}` : ""}`;
      wrap.appendChild(role);

      if (msg.toolNotes && msg.toolNotes.length) {
        for (const note of msg.toolNotes) {
          const toolNode = document.createElement("div");
          toolNode.className = `ai-tool-note${note.ok === false ? " failed" : ""}`;
          toolNode.textContent = note.text;
          wrap.appendChild(toolNode);
        }
      }

      const bubble = document.createElement("div");
      bubble.className = "ai-bubble";

      if (msg.reasoning) {
        const details = document.createElement("details");
        details.className = "ai-reasoning";
        const summary = document.createElement("summary");
        summary.textContent = msg.reasoningOpen ? "推理摘要（点击收起）" : "推理摘要（点击展开）";
        details.open = Boolean(msg.reasoningOpen);
        details.appendChild(summary);
        const body = document.createElement("div");
        body.textContent = msg.reasoning;
        details.appendChild(body);
        details.addEventListener("toggle", () => {
          msg.reasoningOpen = details.open;
        });
        bubble.appendChild(details);
      }

      const textNode = document.createElement("div");
      if (msg.role === "assistant") {
        textNode.className = "ai-markdown";
        if (msg.content) {
          textNode.innerHTML = renderMarkdown(msg.content);
        } else {
          textNode.textContent = msg.streaming ? "…" : "";
        }
      } else {
        textNode.className = "ai-plain";
        textNode.textContent = msg.content || (msg.streaming ? "…" : "");
      }
      bubble.appendChild(textNode);
      wrap.appendChild(bubble);

      if (msg.images && msg.images.length) {
        const imagesRow = document.createElement("div");
        imagesRow.className = "ai-msg-meta";
        imagesRow.textContent = `含图片: ${msg.images.join(", ")}`;
        wrap.appendChild(imagesRow);
      }

      el.messages.appendChild(wrap);
    }
    scrollToBottom();
  }

  function updateModelSelectOptions(models = []) {
    const datalist = el.cfgModelList;
    datalist.innerHTML = "";
    for (const m of models) {
      const opt = document.createElement("option");
      opt.value = m.id;
      opt.label = m.ownedBy ? `${m.id} (${m.ownedBy})` : m.id;
      datalist.appendChild(opt);
    }
  }

  function renderEffortOptions(efforts, selected) {
    const options = Array.from(new Set([...(efforts || EFFORT_FALLBACK)]));
    if (selected && !options.includes(selected)) options.push(selected);
    el.cfgEffort.innerHTML = "";
    for (const effort of options) {
      const opt = document.createElement("option");
      opt.value = effort;
      opt.textContent = effort;
      el.cfgEffort.appendChild(opt);
    }
    if (selected) el.cfgEffort.value = selected;
  }

  function renderProfileCheckboxes(container, values, selected) {
    for (const input of container.querySelectorAll('input[type="checkbox"]')) {
      input.checked = selected.includes(input.value);
    }
  }

  function setProfileFields(profile) {
    el.profContext.value = profile.contextWindow ?? "";
    el.profMaxOut.value = profile.maxOutputTokens ?? "";
    renderProfileCheckboxes(el.profModalities, null, profile.inputModalities || []);
    renderProfileCheckboxes(el.profEfforts, null, profile.supportedEfforts || []);
    el.profNotes.value = profile.notes || "";
  }

  function readProfileFields() {
    const modalities = [...el.profModalities.querySelectorAll('input[type="checkbox"]')]
      .filter((i) => i.checked)
      .map((i) => i.value);
    const efforts = [...el.profEfforts.querySelectorAll('input[type="checkbox"]')]
      .filter((i) => i.checked)
      .map((i) => i.value);
    return {
      contextWindow: Number(el.profContext.value) || 272000,
      maxOutputTokens: Number(el.profMaxOut.value) || 65536,
      inputModalities: modalities.length ? modalities : ["text"],
      supportedEfforts: efforts.length ? efforts : EFFORT_FALLBACK,
      defaultEffort: el.cfgEffort.value || "medium",
      notes: el.profNotes.value || "",
    };
  }

  function currentModelProfile() {
    const model = el.cfgModel.value.trim() || state.config.model;
    if (state.modelProfiles[model]) return state.modelProfiles[model];
    // Build from current UI inputs as an inferred profile for an unknown model.
    const profile = readProfileFields();
    profile.notes = profile.notes || "自动推断，可在模型能力中修改";
    state.modelProfiles[model] = profile;
    return profile;
  }

  function syncProfileForSelectedModel() {
    const model = el.cfgModel.value.trim();
    if (!model) return;
    if (!state.modelProfiles[model]) {
      state.modelProfiles[model] = {
        contextWindow: 272000,
        maxOutputTokens: 65536,
        inputModalities: ["text", "image"],
        supportedEfforts: EFFORT_FALLBACK,
        defaultEffort: "medium",
        notes: "自动推断，可在模型能力中修改",
      };
    }
    const profile = state.modelProfiles[model];
    setProfileFields(profile);
    renderEffortOptions(profile.supportedEfforts, state.modalDraft?.effort || profile.defaultEffort || "medium");
  }

  function openSettings() {
    if (!state.config) return;
    const cfg = state.config;
    state.modelProfiles = JSON.parse(JSON.stringify(cfg.modelProfiles || {}));
    state.modalDraft = { effort: cfg.effort || "medium" };
    el.cfgEndpoint.value = cfg.endpoint || "";
    el.cfgApiKey.value = "";
    el.cfgApiKey.placeholder = cfg.hasApiKey ? "已保存（留空保持不变，输入新值覆盖）" : "留空表示不发送 Authorization";
    el.cfgWire.value = cfg.wireApi === "chat" ? "chat" : "responses";
    el.cfgModel.value = cfg.model || "";
    el.cfgSummary.value = cfg.reasoningSummary || "auto";
    el.cfgTemp.value = cfg.temperature ?? 0.4;
    el.cfgMaxOut.value = cfg.maxOutputTokens ?? 65536;
    el.cfgStream.checked = cfg.stream !== false;
    el.cfgSystem.value = cfg.systemPrompt || "";
    el.modelsStatus.textContent = "";
    updateModelSelectOptions([]);
    syncProfileForSelectedModel();
    renderEffortOptions(currentModelProfile().supportedEfforts, cfg.effort || "medium");
    el.modal.hidden = false;
    ai.setEamsVisible(false);
  }

  function closeSettings() {
    el.modal.hidden = true;
    state.modalDraft = null;
    ai.setEamsVisible(true);
  }

  async function getModelsFromEndpoint() {
    const endpoint = el.cfgEndpoint.value.trim();
    const apiKey = el.cfgApiKey.value;
    el.getModelsBtn.disabled = true;
    el.modelsStatus.textContent = "正在获取模型列表...";
    try {
      const override = { endpoint };
      if (apiKey) override.apiKey = apiKey;
      const result = await ai.listModels(override);
      if (!result || !result.ok) {
        el.modelsStatus.textContent = `获取失败: ${result?.error || "未知错误"}`;
        return;
      }
      state.fetchedModels = result.models || [];
      updateModelSelectOptions(state.fetchedModels);
      for (const m of state.fetchedModels) {
        state.modelProfiles[m.id] = m.profile;
      }
      const current = el.cfgModel.value.trim();
      if (!current && state.fetchedModels.length) {
        el.cfgModel.value = state.fetchedModels[0].id;
        syncProfileForSelectedModel();
      } else if (current && state.modelProfiles[current]) {
        syncProfileForSelectedModel();
      }
      el.modelsStatus.textContent = `已获取 ${state.fetchedModels.length} 个模型（可下拉选择）`;
    } finally {
      el.getModelsBtn.disabled = false;
    }
  }

  async function saveSettings() {
    const model = el.cfgModel.value.trim();
    if (!model) {
      el.modelsStatus.textContent = "请填写或选择模型";
      return;
    }
    const profile = readProfileFields();
    profile.defaultEffort = el.cfgEffort.value || profile.defaultEffort;
    state.modelProfiles[model] = profile;

    const patch = {
      endpoint: el.cfgEndpoint.value.trim(),
      wireApi: el.cfgWire.value,
      model,
      effort: el.cfgEffort.value,
      reasoningSummary: el.cfgSummary.value,
      temperature: Number(el.cfgTemp.value),
      maxOutputTokens: Number(el.cfgMaxOut.value),
      stream: el.cfgStream.checked,
      systemPrompt: el.cfgSystem.value,
      modelProfiles: state.modelProfiles,
    };
    if (el.cfgApiKey.value) patch.apiKey = el.cfgApiKey.value;
    const saved = await ai.saveConfig(patch);
    if (saved) {
      state.config = saved;
      renderModelBadge();
      closeSettings();
      setToolbarStatus("设置已保存");
      setTimeout(() => setToolbarStatus(""), 1800);
    }
  }

  function addMessage(message) {
    state.messages.push(message);
    renderMessages();
    return message;
  }

  function buildApiMessages(messages) {
    const out = [];
    for (const msg of messages) {
      if (msg.role !== "user" && msg.role !== "assistant") continue;
      if (msg.role === "user" && msg.imagesData && msg.imagesData.length) {
        const content = [{ type: "text", text: msg.content || "" }];
        for (const img of msg.imagesData) {
          content.push({ type: "image", dataUrl: img.dataUrl });
        }
        out.push({ role: "user", content });
      } else {
        out.push({ role: msg.role, content: msg.content || "" });
      }
    }
    return out;
  }

  function setBusy(busy) {
    state.busy = busy;
    el.sendBtn.disabled = busy;
    el.stopBtn.hidden = !busy;
    el.input.disabled = busy;
  }

  function currentModelProfilePayload() {
    const model = state.config?.model;
    return state.config?.modelProfiles?.[model] || null;
  }

  async function sendMessage(textOverride) {
    if (state.busy || !state.config) return;
    const text = (textOverride !== undefined ? textOverride : el.input.value).trim();
    if (!text && !state.pendingAttachments.length) return;

    const attachments = state.pendingAttachments.slice();
    const userMsg = {
      role: "user",
      content: text,
      images: attachments.map((a) => a.name),
      imagesData: attachments.map((a) => ({ name: a.name, dataUrl: a.dataUrl })),
      meta: nowLabel(),
    };
    addMessage(userMsg);
    el.input.value = "";
    state.pendingAttachments = [];
    renderAttachments();

    const assistantMsg = {
      role: "assistant",
      content: "",
      reasoning: "",
      toolNotes: [],
      streaming: true,
      meta: `${state.config.model} · ${nowLabel()}`,
    };
    addMessage(assistantMsg);

    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    state.activeRequestId = requestId;
    setBusy(true);
    setToolbarStatus("正在思考...");

    const payload = {
      requestId,
      messages: buildApiMessages(state.messages.slice(0, -1)),
      model: state.config.model,
      effort: state.config.effort,
      wireApi: state.config.wireApi,
      profile: currentModelProfilePayload(),
    };

    ai.chat(payload);
  }

  function renderAttachments() {
    if (!state.pendingAttachments.length) {
      el.attachments.hidden = true;
      el.attachments.innerHTML = "";
      return;
    }
    el.attachments.hidden = false;
    el.attachments.innerHTML = "";
    for (let i = 0; i < state.pendingAttachments.length; i += 1) {
      const att = state.pendingAttachments[i];
      const chip = document.createElement("span");
      chip.className = "ai-attachment-chip";
      chip.appendChild(document.createTextNode(`🖼 ${att.name}`));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "✕";
      remove.title = "移除图片";
      remove.addEventListener("click", () => {
        state.pendingAttachments.splice(i, 1);
        renderAttachments();
      });
      chip.appendChild(remove);
      el.attachments.appendChild(chip);
    }
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(reader.error || new Error("读取图片失败"));
      reader.readAsDataURL(file);
    });
  }

  function handleAiEvent(event) {
    if (!event || (state.activeRequestId && event.requestId && event.requestId !== state.activeRequestId)) {
      return;
    }
    const last = state.messages[state.messages.length - 1];
    if (!last || last.role !== "assistant") return;

    if (event.type === "text") {
      last.content += event.delta || "";
      last.streaming = true;
      renderMessages();
    } else if (event.type === "reasoning") {
      last.reasoning += event.delta || "";
      renderMessages();
    } else if (event.type === "tool") {
      if (event.status === "start") {
        if (!state.pendingToolArgs) state.pendingToolArgs = {};
        state.pendingToolArgs[event.callId || event.name] = event.args || "";
        const startLabelMap = {
          bettereams_workspace: "读取暂存课表",
          search_semester_courses: "检索本学期开课",
          course_reviews: "查询课程评价",
          course_plan_match: "比对课程归属与个人计划",
          get_agenda: "读取日程",
          course_briefing: "查询课程全景资料",
          course_offerings: "查询历年与本学期开课",
          classroom_status: "查询教室占用",
          acmoj_homework: "查询 ACMOJ 作业",
          plan_completion_audit: "解析个人计划完成情况",
        };
        setToolbarStatus(`正在${startLabelMap[event.name] || `调用工具 ${event.name}`}...`);
      } else if (event.status === "done") {
        const labelMap = {
          bettereams_workspace: "暂存课表",
          search_semester_courses: "本学期开课",
          course_reviews: "课程评价",
          course_plan_match: "归属与计划比对",
          get_agenda: "日程",
          course_briefing: "课程全景",
          course_offerings: "历年/本学期开课",
          classroom_status: "教室查询",
          acmoj_homework: "ACMOJ",
          plan_completion_audit: "计划诊断",
        };
        const label = labelMap[event.name] || event.name;
        const rawArgs = state.pendingToolArgs?.[event.callId || event.name] || "";
        let argSummary = "";
        try {
          const parsed = typeof rawArgs === "string" && rawArgs ? JSON.parse(rawArgs) : rawArgs || {};
          argSummary =
            parsed.query ||
            parsed.room ||
            parsed.courseType ||
            parsed.department ||
            parsed.teacher ||
            (Array.isArray(parsed.courses) && parsed.courses.length ? parsed.courses.slice(0, 3).join(",") : "");
        } catch {
          argSummary = "";
        }
        const title = argSummary ? `${label} · ${argSummary}` : label;
        last.toolNotes.push({
          ok: event.ok !== false,
          text: event.ok === false ? `工具 ${title} 失败: ${event.error || "未知错误"}` : `已调用工具: ${title}`,
        });
        setToolbarStatus(event.ok === false ? `工具 ${title} 失败` : `工具 ${title} 已完成`);
        renderMessages();
      }
    } else if (event.type === "context" && event.status) {
      el.ctxStatus.textContent = formatContextStatus(event.status);
    } else if (event.type === "error") {
      last.streaming = false;
      last.role = "system";
      last.content = `请求失败: ${event.error || "未知错误"}`;
      renderMessages();
      setBusy(false);
      setToolbarStatus("");
      state.activeRequestId = null;
    } else if (event.type === "aborted") {
      last.streaming = false;
      last.content += "\n\n*(已停止生成)*";
      renderMessages();
      setBusy(false);
      setToolbarStatus("");
      state.activeRequestId = null;
    }
  }

  function handleAiResult(result) {
    if (!result || (state.activeRequestId && result.requestId && result.requestId !== state.activeRequestId)) {
      return;
    }
    const last = state.messages[state.messages.length - 1];
    if (result && last && last.role === "assistant") {
      if (result.ok) {
        if (result.text !== undefined && result.text !== "") {
          last.content = result.text;
        }
        if (result.reasoning !== undefined && result.reasoning !== "") {
          last.reasoning = result.reasoning;
        }
        last.streaming = false;
        const bits = [];
        if (result.wireApi === "chat") bits.push("chat");
        if (result.fallbackNote) bits.push("fallback");
        if (result.usage) {
          const total = result.usage.total_tokens ?? result.usage.totalTokens;
          if (total != null) bits.push(`${total} tok`);
        }
        if (bits.length) last.meta = `${state.config.model} · ${bits.join(" · ")} · ${nowLabel()}`;
      } else if (!result.aborted && result.error) {
        last.role = "system";
        last.streaming = false;
        last.content = `请求失败: ${result.error}`;
      }
      renderMessages();
    } else if (result && result.ok === false && result.error) {
      addMessage({ role: "system", content: `请求失败: ${result.error}`, meta: nowLabel() });
    }
    setBusy(false);
    setToolbarStatus("");
    state.activeRequestId = null;
  }

  function wireEvents() {
    el.toggle.addEventListener("click", async () => {
      if (!state.config) return;
      const open = !state.config.sidebar.open;
      const saved = await ai.saveConfig({ sidebar: { ...state.config.sidebar, open } });
      if (saved) {
        state.config = saved;
        renderSidebarVisibility();
        if (open) refreshContextStatus();
      }
    });

    el.close.addEventListener("click", async () => {
      if (!state.config) return;
      const saved = await ai.saveConfig({ sidebar: { ...state.config.sidebar, open: false } });
      if (saved) {
        state.config = saved;
        renderSidebarVisibility();
      }
    });

    el.newChat.addEventListener("click", () => {
      state.messages = [];
      renderMessages();
      setToolbarStatus("");
    });

    el.settingsBtn.addEventListener("click", openSettings);
    el.modalClose.addEventListener("click", closeSettings);
    el.modalCancel.addEventListener("click", closeSettings);
    el.modalSave.addEventListener("click", saveSettings);
    el.modal.addEventListener("click", (event) => {
      if (event.target === el.modal) closeSettings();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !el.modal.hidden) closeSettings();
    });
    el.modalReset.addEventListener("click", async () => {
      if (!window.confirm("确定恢复默认 AI 设置？当前端点、模型与密钥会被重置。")) return;
      const saved = await ai.resetConfig();
      if (saved) {
        state.config = saved;
        renderModelBadge();
        renderContextBar();
        renderSidebarVisibility();
        closeSettings();
      }
    });

    el.getModelsBtn.addEventListener("click", getModelsFromEndpoint);
    el.cfgModel.addEventListener("change", syncProfileForSelectedModel);
    el.cfgModel.addEventListener("input", () => {
      if (state.modelProfiles[el.cfgModel.value.trim()]) syncProfileForSelectedModel();
    });

    for (const checkbox of [el.ctxWorkspace, el.ctxAgenda, el.ctxCurriculum, el.ctxPlan].filter(Boolean)) {
      checkbox.addEventListener("change", async () => {
        if (!state.config) return;
        const contextPatch = {
          workspace: el.ctxWorkspace ? el.ctxWorkspace.checked : true,
          agenda: el.ctxAgenda.checked,
          curriculum: el.ctxCurriculum.checked,
          planAudit: el.ctxPlan.checked,
        };
        const saved = await ai.saveConfig({ context: contextPatch });
        if (saved) {
          state.config = saved;
          el.ctxStatus.textContent = "上下文已更新";
          setTimeout(() => (el.ctxStatus.textContent = ""), 1800);
        }
      });
    }

    el.inputForm.addEventListener("submit", (event) => {
      event.preventDefault();
      sendMessage();
    });

    el.input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        sendMessage();
      }
    });

    el.stopBtn.addEventListener("click", () => {
      if (state.activeRequestId) ai.abort(state.activeRequestId);
    });

    el.imageInput.addEventListener("change", async () => {
      const files = [...(el.imageInput.files || [])];
      for (const file of files) {
        if (!/^image\//.test(file.type)) continue;
        try {
          const dataUrl = await readFileAsDataUrl(file);
          state.pendingAttachments.push({ name: file.name, dataUrl });
        } catch {
          // ignore broken image
        }
      }
      el.imageInput.value = "";
      renderAttachments();
    });

    document.querySelectorAll(".quick-prompt").forEach((btn) => {
      btn.addEventListener("click", () => sendMessage(btn.dataset.prompt || ""));
    });

    // Resize handle
    let resizeStartX = 0;
    let resizeStartWidth = 0;
    let resizing = false;
    el.resize.addEventListener("mousedown", (event) => {
      resizing = true;
      resizeStartX = event.clientX;
      resizeStartWidth = state.sidebarWidth;
      document.body.style.cursor = "col-resize";
      event.preventDefault();
    });
    window.addEventListener("mousemove", (event) => {
      if (!resizing) return;
      const next = Math.min(960, Math.max(260, Math.round(resizeStartWidth + (resizeStartX - event.clientX))));
      state.sidebarWidth = next;
      el.sidebar.style.width = `${next}px`;
    });
    window.addEventListener("mouseup", async () => {
      if (!resizing) return;
      resizing = false;
      document.body.style.cursor = "";
      if (state.config) {
        const saved = await ai.saveConfig({ sidebar: { ...state.config.sidebar, width: state.sidebarWidth } });
        if (saved) {
          state.config = saved;
          renderSidebarVisibility();
        }
      }
    });

    el.messages.addEventListener("click", (event) => {
      const link = event.target.closest && event.target.closest("a[data-external-link]");
      if (!link) return;
      event.preventDefault();
      const href = link.getAttribute("href") || "";
      if (/^https?:\/\//i.test(href)) ai.openExternal(href);
    });

    ai.onEvent(handleAiEvent);
    ai.onResult(handleAiResult);
    ai.onConfigChange((config) => {
      if (!config) return;
      state.config = config;
      renderModelBadge();
      renderContextBar();
      renderSidebarVisibility();
    });
  }

  async function refreshContextStatus() {
    try {
      const preview = await ai.getContextPreview();
      if (preview?.status) {
        el.ctxStatus.textContent = formatContextStatus(preview.status);
      }
    } catch {
      // ignore
    }
  }

  async function init() {
    state.config = await ai.getConfig();
    state.sidebarWidth = state.config?.sidebar?.width || 420;
    renderModelBadge();
    renderContextBar();
    renderSidebarVisibility();
    renderMessages();
    setToolbarStatus("");
    wireEvents();
    refreshContextStatus();
  }

  init();
})();
