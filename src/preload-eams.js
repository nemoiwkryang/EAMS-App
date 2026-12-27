const { contextBridge, ipcRenderer, webFrame } = require("electron");
const fs = require("fs");
const path = require("path");

const ELECT_PAGE_RE =
  /^https?:\/\/eams\.shanghaitech\.edu\.cn\/eams\/stdElectCourse(?:!defaultPage)?\.action(?:[?#]|$)/i;

const PAGES_SCRIPT_PATH = path.join(__dirname, "pages", "beams-pages.js");

function injectPagesPolish() {
  try {
    const code = fs.readFileSync(PAGES_SCRIPT_PATH, "utf8");
    webFrame.executeJavaScript(code, true).catch((err) => {
      console.error("[BetterEAMS Desktop] Page polish injection failed:", err);
    });
  } catch (err) {
    console.error("[BetterEAMS Desktop] Failed to load page polish script:", err);
  }
}

// BetterEAMS userscript v0.11.0 用到 @grant GM_xmlhttpRequest（拉 CourseBench 评分）。
// preload 在隔离世界，页面脚本在主世界；用 contextBridge 暴露两个函数把请求转发给主进程。
function installGmBridge() {
  contextBridge.exposeInMainWorld("__beamsGm", {
    send: (reqId, opts) => ipcRenderer.send("gm:request", reqId, opts),
    onResponse: (handler) => {
      ipcRenderer.on("gm:response", (_event, reqId, result) => {
        try {
          handler(reqId, result);
        } catch (err) {
          console.error("[BetterEAMS Desktop] gm response handler failed:", err);
        }
      });
    },
  });
}

if (window.top === window.self) {
  installGmBridge();

  window.addEventListener(
    "wheel",
    (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.deltaY === 0) return;
      event.preventDefault();
      ipcRenderer.send("view:zoom-wheel", event.deltaY < 0 ? 1 : -1);
    },
    { passive: false }
  );

  // The page-polish layer decides which route it belongs to, so it is safe to
  // evaluate on every EAMS page (it exits immediately on unknown paths).
  injectPagesPolish();

  if (ELECT_PAGE_RE.test(window.location.href)) {
    const payload = ipcRenderer.sendSync("bettereams:get-script");
    if (payload && payload.code) {
      // Provide unsafeWindow pointing to the page's main window（对应 Tampermonkey 的 @grant unsafeWindow），
      // 以及 GM_xmlhttpRequest（走主进程 https 代理，绕过 CORS）。
      const wrapped = [
        "(() => {",
        "  const unsafeWindow = window;",
        "  const __gmPending = Object.create(null);",
        "  if (window.__beamsGm && typeof window.__beamsGm.onResponse === 'function') {",
        "    window.__beamsGm.onResponse((reqId, result) => {",
        "      const cb = __gmPending[reqId];",
        "      if (!cb) return;",
        "      delete __gmPending[reqId];",
        "      if (result && result.error) {",
        "        if (typeof cb.onerror === 'function') cb.onerror({ error: result.error });",
        "        return;",
        "      }",
        "      if (typeof cb.onload === 'function') {",
        "        cb.onload({ status: result && result.status, responseText: (result && result.body) || '', responseHeaders: '' });",
        "      }",
        "    });",
        "  }",
        "  const GM_xmlhttpRequest = (details) => {",
        "    const d = details || {};",
        "    const reqId = 'gm' + Date.now() + Math.random().toString(36).slice(2);",
        "    __gmPending[reqId] = d;",
        "    if (!window.__beamsGm || typeof window.__beamsGm.send !== 'function') {",
        "      delete __gmPending[reqId];",
        "      if (typeof d.onerror === 'function') d.onerror({ error: 'gm bridge unavailable' });",
        "      return { abort() {} };",
        "    }",
        "    window.__beamsGm.send(reqId, {",
        "      method: d.method || 'GET',",
        "      url: d.url,",
        "      headers: d.headers || {},",
        "      timeout: d.timeout || 15000,",
        "    });",
        "    return { abort() {} };",
        "  };",
        payload.code,
        "})();",
      ].join("\n");

      webFrame.executeJavaScript(wrapped, true).catch((err) => {
        console.error("[BetterEAMS Desktop] Script injection failed:", err);
      });
    }
  }
}
