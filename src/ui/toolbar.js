const bridge = window.betterEamsBridge;

const btnBack = document.getElementById("btn-back");
const btnForward = document.getElementById("btn-forward");
const btnReload = document.getElementById("btn-reload");
const urlForm = document.getElementById("url-form");
const urlInput = document.getElementById("url-input");
const btnBetterEams = document.getElementById("btn-bettereams");
const betterEamsLabel = document.getElementById("bettereams-label");
const btnAuthRefresh = document.getElementById("btn-auth-refresh");
const authLabel = document.getElementById("auth-label");
const btnZoomOut = document.getElementById("btn-zoom-out");
const btnZoomReset = document.getElementById("btn-zoom-reset");
const btnZoomIn = document.getElementById("btn-zoom-in");
const btnDevtools = document.getElementById("btn-devtools");
const toastBox = document.getElementById("toast-box");
const statusCard = document.querySelector(".status-card");
const stageBadge = document.getElementById("stage-badge");
const stageTitle = document.getElementById("stage-title");
const stageDetail = document.getElementById("stage-detail");
const btnStageRetry = document.getElementById("btn-stage-retry");
const tabButtons = [...document.querySelectorAll(".tab-btn[data-route]")];

const TAB_PATTERNS = {
  elect: /\/eams\/stdElectCourse(?:!defaultPage)?\.action/i,
  home: /\/eams\/home\.action/i,
  timetable: /\/eams\/courseTableForStd/i,
  plan: /\/eams\/myPlan/i,
  exams: /\/eams\/stdExamTable/i,
  grades: /\/eams\/teach\/grade\/course\/person/i,
};

function renderState(state) {
  if (!state) return;

  btnBack.disabled = !state.canGoBack;
  btnForward.disabled = !state.canGoForward;
  btnReload.classList.toggle("is-loading", Boolean(state.isLoading));

  if (document.activeElement !== urlInput && state.currentUrl) {
    urlInput.value = state.currentUrl;
  }

  btnAuthRefresh.classList.remove("is-ready", "is-loading", "is-error");
  btnAuthRefresh.classList.add(`is-${state.authStatus}`);

  if (state.authStatus === "ready") {
    const identity = state.student?.name
      ? `${state.student.name}${state.student.sid ? ` (${state.student.sid})` : ""}`
      : "TechPie 已连接";
    authLabel.textContent = `${identity} · 刷新凭据`;
  } else if (state.authStatus === "loading") {
    authLabel.textContent = "TechPie 认证中...";
  } else {
    authLabel.textContent = "凭据异常 · 点击重试";
  }

  btnBetterEams.classList.toggle("is-injected", Boolean(state.betterEamsInjected));
  betterEamsLabel.textContent = state.betterEamsInjected
    ? `BetterEAMS v${state.betterEamsVersion} 已注入`
    : `BetterEAMS v${state.betterEamsVersion}`;

  if (typeof state.zoomFactor === "number" && Number.isFinite(state.zoomFactor)) {
    const pct = Math.round(state.zoomFactor * 100);
    btnZoomReset.textContent = `${pct}%`;
    btnZoomOut.disabled = state.zoomFactor <= 0.501;
    btnZoomIn.disabled = state.zoomFactor >= 1.999;
  }

  for (const btn of tabButtons) {
    const pattern = TAB_PATTERNS[btn.dataset.route];
    btn.classList.toggle("is-active", Boolean(pattern && pattern.test(state.currentUrl || "")));
  }

  if (state.toast) {
    toastBox.textContent = state.toast;
    toastBox.hidden = false;
  } else {
    toastBox.hidden = true;
  }

  statusCard.classList.toggle("is-error", state.authStatus === "error");
  if (state.authStatus === "error") {
    stageBadge.textContent = "TechPie 凭据异常";
    stageTitle.textContent = "无法自动登录 EAMS";
    stageDetail.textContent = state.authMessage || "请检查 TechPie 登录状态与密钥环。";
    btnStageRetry.hidden = false;
  } else if (state.authStatus === "loading") {
    stageBadge.textContent = "TechPie 持久凭据通道";
    stageTitle.textContent = "正在连接 EAMS 教务系统...";
    stageDetail.textContent = state.authMessage || "正在读取 TechPie 会话并注入 Cookie...";
    btnStageRetry.hidden = true;
  }
}

btnBack.addEventListener("click", () => bridge.goBack());
btnForward.addEventListener("click", () => bridge.goForward());
btnReload.addEventListener("click", () => bridge.reload());
btnZoomOut.addEventListener("click", () => bridge.stepZoomFactor(-0.05));
btnZoomIn.addEventListener("click", () => bridge.stepZoomFactor(0.05));
btnZoomReset.addEventListener("click", () => bridge.resetZoomFactor());
btnDevtools.addEventListener("click", () => bridge.toggleDevTools());

window.addEventListener(
  "wheel",
  (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.deltaY === 0) return;
    event.preventDefault();
    bridge.stepZoomFactor(event.deltaY < 0 ? 0.05 : -0.05);
  },
  { passive: false }
);

urlForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const value = urlInput.value.trim();
  if (value) bridge.navigate(value);
  urlInput.blur();
});

for (const btn of tabButtons) {
  btn.addEventListener("click", () => {
    bridge.navigate(btn.dataset.route);
  });
}

btnAuthRefresh.addEventListener("click", () => bridge.refreshAuth());
btnStageRetry.addEventListener("click", () => bridge.refreshAuth());

btnBetterEams.addEventListener("click", async () => {
  btnBetterEams.disabled = true;
  betterEamsLabel.textContent = "正在检查更新...";
  try {
    await bridge.checkBetterEamsUpdate();
  } finally {
    btnBetterEams.disabled = false;
  }
});

bridge.onStateChange(renderState);
bridge.getInitialState().then(renderState);
