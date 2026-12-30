const invoke = window.__TAURI__?.core?.invoke;
const currentWindow =
  window.__TAURI__?.window?.getCurrentWindow?.() ??
  window.__TAURI__?.webviewWindow?.getCurrentWebviewWindow?.();

const configPathEl = document.getElementById("config-path");
const runtimePortEl = document.getElementById("runtime-port");
const statusEl = document.getElementById("status");
const panelTitleEl = document.getElementById("panel-title");
const panelDescEl = document.getElementById("panel-desc");
const lanDetailsEl = document.getElementById("lan-details");
const notificationOptionsEl = document.getElementById("notification-options");

const portInput = document.getElementById("http-port");
const codexManualPathsInput = document.getElementById("codex-manual-paths");
const codexDetectedPaths = document.getElementById("codex-detected-paths");
const codexMissingPaths = document.getElementById("codex-missing-paths");
const recentLog = document.getElementById("recent-log");

const saveButton = document.getElementById("save");
const closeButton = document.getElementById("close");
const installIntegrationButton = document.getElementById("install-integration");
const installCursorIntegrationButton = document.getElementById("install-cursor-integration");
const removeIntegrationButton = document.getElementById("remove-integration");
const prepareUninstallButton = document.getElementById("prepare-uninstall");
const refreshDiagnosticsButton = document.getElementById("refresh-diagnostics");
const copyDiagnosticsButton = document.getElementById("copy-diagnostics");
const openAppLogButton = document.getElementById("open-app-log");
const runCacheCleanupButton = document.getElementById("run-cache-cleanup");

const alwaysOnTopCheckbox = document.getElementById("always-on-top");
const autoDismissDoneCheckbox = document.getElementById("auto-dismiss-done");
const autoCleanupStaleCacheCheckbox = document.getElementById("auto-cleanup-stale-cache");
const sshTargetsListEl = document.getElementById("ssh-targets-list");
const addSshTargetButton = document.getElementById("add-ssh-target");
const sshDiscoveryBannerEl = document.getElementById("ssh-discovery-banner");
const originAliasesInput = document.getElementById("origin-aliases");
const remoteCodexViaSshCheckbox = document.getElementById("remote-codex-via-ssh");
const sshCodexPathEl = document.getElementById("ssh-codex-path");
const diagnosticsPathsEl = document.getElementById("diagnostics-paths");
const httpTokenEl = document.getElementById("http-token");
const localAddressesEl = document.getElementById("local-addresses");
const remoteInstallCommand = document.getElementById("remote-install-command");
const refreshRemoteButton = document.getElementById("refresh-remote");
const copyInstallCommandButton = document.getElementById("copy-install-command");
const copySshCommandButton = document.getElementById("copy-ssh-command");
const regenerateTokenButton = document.getElementById("regenerate-token");

const notificationsEnabledCheckbox = document.getElementById("notifications-enabled");
const notifyWaitingCheckbox = document.getElementById("notify-waiting");
const notifyDoneCheckbox = document.getElementById("notify-done");

const appVersionEl = document.getElementById("app-version");
const checkUpdateButton = document.getElementById("check-update");
const updateCardEl = document.getElementById("update-card");
const updateVersionEl = document.getElementById("update-version");
const updateNotesEl = document.getElementById("update-notes");
const installUpdateButton = document.getElementById("install-update");
const updateStatusEl = document.getElementById("update-status");
const updateProgressWrapEl = document.getElementById("update-progress-wrap");
const updateProgressFillEl = document.getElementById("update-progress-fill");
const updateProgressTextEl = document.getElementById("update-progress-text");
const autoUpdateCheckbox = document.getElementById("auto-update-enabled");
const newsBaseUrlInput = document.getElementById("news-base-url");
const proxyUrlInput = document.getElementById("proxy-url");
const cacheCleanupStatusEl = document.getElementById("cache-cleanup-status");

const tauriEvent = window.__TAURI__?.event;

let lastDiagnostics = null;
let activePanel = "general";
let pendingUpdate = null;

document.querySelectorAll(".nav-item").forEach((button) => {
  button.addEventListener("click", () => switchPanel(button.dataset.panel));
});

document.querySelectorAll('input[name="http-bind"]').forEach((input) => {
  input.addEventListener("change", syncLanDetailsVisibility);
});

const snapToggle = document.getElementById("snap");
const themes = document.querySelector(".themes");
for (const [theme,label] of Object.entries({mint:"薄荷灰",mist:"雾蓝",lilac:"淡紫",apricot:"暖杏",pearl:"珍珠灰"})) {
  const button = document.createElement("button");
  button.type = "button";
  button.disabled = true;
  button.dataset.theme = theme;
  button.textContent = label;
  button.onclick = () => saveUI("set_appearance",{theme});
  themes.append(button);
}
const controls = document.querySelectorAll('.themes button, #snap, input[name="display-mode"]');
let currentUI, writing = false;
function showUI(config) {
  if (!config) return;
  currentUI = config;
  document.documentElement.dataset.theme = config.theme || "mint";
  setDisplayMode(config.displayMode);
  for (const button of themes.children) {
    button.setAttribute("aria-pressed", String(button.dataset.theme === (config.theme || "mint")));
  }
  document.getElementById("snap-row").hidden = !config.taskbarSupported;
  snapToggle.checked = !!config.taskbarSnapEnabled;
  controls.forEach(el => el.disabled = writing);
}
async function reloadUI() {
  const previous = currentUI;
  try {
    const ui = await invoke("get_ui_config");
    if (!writing && previous === currentUI) showUI(ui);
  } catch (error) { setStatus(String(error),true); }
}
async function saveUI(command,args) {
  writing = true;
  controls.forEach(el => el.disabled = true);
  try {
    showUI(await invoke(command,args));
  } catch (error) {
    setStatus("外观设置未保存 · " + error,true);
  } finally {
    writing = false;
    showUI(currentUI);
  }
}
tauriEvent?.listen("config-changed", ({payload}) => showUI(payload));
void reloadUI();
snapToggle.onchange = () => saveUI("set_appearance",{snap:snapToggle.checked});
document.querySelectorAll('input[name="display-mode"]').forEach(input => {
  input.onchange = () => saveUI("set_display_mode",{mode:getDisplayMode()});
});

autoDismissDoneCheckbox.addEventListener("change", async () => {
  try {
    await invoke("set_done_light_auto_dismiss", {
      enabled: autoDismissDoneCheckbox.checked,
    });
  } catch (error) {
    console.debug("set_done_light_auto_dismiss", error);
  }
});

autoUpdateCheckbox?.addEventListener("change", async () => {
  try {
    await invoke("set_auto_update_enabled", {
      enabled: autoUpdateCheckbox.checked,
    });
  } catch (error) {
    console.debug("set_auto_update_enabled", error);
  }
});

notificationsEnabledCheckbox.addEventListener("change", syncNotificationOptions);

saveButton.addEventListener("click", saveSettings);
closeButton.addEventListener("click", closeSettings);

// Save button reflects unsaved changes: disabled (grey) until the user edits
// something. Fields that save instantly (display mode / auto-dismiss /
// auto-update) are excluded since they don't need the Save button.
function markDirty() {
  saveButton.disabled = false;
}
function markClean() {
  saveButton.disabled = true;
}
saveButton.disabled = true;
const INSTANT_SAVE_SELECTOR =
  '[name="display-mode"], #snap, #auto-dismiss-done, #auto-update-enabled';
document.addEventListener("change", (event) => {
  const target = event.target;
  if (!target.matches?.("input, textarea, select")) return;
  if (target.matches?.(INSTANT_SAVE_SELECTOR)) return;
  markDirty();
});
document.addEventListener("input", (event) => {
  const target = event.target;
  if (!target.matches?.("input, textarea, select")) return;
  if (target.matches?.(INSTANT_SAVE_SELECTOR)) return;
  markDirty();
});
configPathEl.addEventListener("click", openConfigDir);
addSshTargetButton?.addEventListener("click", () => addSshTargetRow());
installIntegrationButton.addEventListener("click", installIntegration);
installCursorIntegrationButton?.addEventListener("click", installCursorIntegration);
removeIntegrationButton.addEventListener("click", removeIntegration);
prepareUninstallButton.addEventListener("click", prepareUninstall);
refreshDiagnosticsButton.addEventListener("click", refreshDiagnostics);
copyDiagnosticsButton.addEventListener("click", copyDiagnostics);
openAppLogButton.addEventListener("click", openAppLog);
runCacheCleanupButton?.addEventListener("click", runCacheCleanupNow);
refreshRemoteButton.addEventListener("click", () => refreshRemoteSetup(true));
copyInstallCommandButton.addEventListener("click", copyInstallCommand);
copySshCommandButton.addEventListener("click", copySshCommand);
regenerateTokenButton.addEventListener("click", regenerateToken);
checkUpdateButton.addEventListener("click", () => checkForUpdates(true));
installUpdateButton.addEventListener("click", installUpdate);

tauriEvent?.listen("open-settings-panel", (event) => {
  switchPanel(event.payload || "general");
});

tauriEvent?.listen("update-available", (event) => {
  showUpdateAvailable(event.payload);
  switchPanel("about");
});

tauriEvent?.listen("update-download-progress", (event) => {
  renderUpdateProgress(event.payload);
});

tauriEvent?.listen("settings-reload", () => {
  void reloadUI();
  void loadSettings();
});

document.querySelectorAll(".copy-inline").forEach((button) => {
  button.addEventListener("click", async () => {
    const target = document.getElementById(button.dataset.copyTarget || "");
    if (!target?.textContent?.trim()) return;
    try {
      await navigator.clipboard.writeText(target.textContent.trim());
      setStatus("命令已复制。");
    } catch (error) {
      setStatus(String(error), true);
    }
  });
});

// Removed focus-triggered reload - it was causing UI lag by reloading
// everything whenever the window gained focus (e.g. switching apps)

function switchPanel(panelId) {
  if (!panelId) return;
  activePanel = panelId;

  document.querySelectorAll(".nav-item").forEach((button) => {
    button.classList.toggle("active", button.dataset.panel === panelId);
  });

  document.querySelectorAll(".panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === `panel-${panelId}`);
  });

  const active = document.getElementById(`panel-${panelId}`);
  if (active) {
    panelTitleEl.textContent = active.dataset.title || "";
    panelDescEl.textContent = active.dataset.desc || "";
  }

  if (panelId === "about") {
    void loadAppVersion();
  }

  if (panelId === "advanced") {
    void refreshDiagnostics();
  }

  if (panelId === "wsl") void refreshCollectors();
  if (panelId === "remote") {
    void loadSshSetupGuide();
    void refreshSshDiscovery();
  }
}

function getHttpBind() {
  return document.querySelector('input[name="http-bind"]:checked')?.value || "127.0.0.1";
}

function setHttpBind(value) {
  const input = document.querySelector(`input[name="http-bind"][value="${value}"]`);
  if (input) {
    input.checked = true;
  } else {
    const custom = document.createElement("input");
    custom.type = "radio";
    custom.name = "http-bind";
    custom.value = value;
    custom.hidden = true;
    document.body.appendChild(custom);
    custom.checked = true;
  }
  syncLanDetailsVisibility();
}

function getDisplayMode() {
  return document.querySelector('input[name="display-mode"]:checked')?.value || "parallel";
}

function setDisplayMode(value) {
  const input = document.querySelector(`input[name="display-mode"][value="${value}"]`);
  if (input) input.checked = true;
}

function syncLanDetailsVisibility() {
  const isLan = getHttpBind() === "0.0.0.0";
  lanDetailsEl.hidden = !isLan;
}

function syncNotificationOptions() {
  notificationOptionsEl.classList.toggle(
    "disabled",
    !notificationsEnabledCheckbox.checked,
  );
}

async function loadSettings() {
  setBusy(true);
  setStatus("正在加载设置…");

  try {
    const config = await invoke("get_app_config");
    setCacheCleanupStatus("");
    setHttpBind(config.httpBind || "127.0.0.1");
    portInput.value = config.httpPort ?? "";
    const configDir = parentDir(config.configPath);
    configPathEl.textContent = configDir || config.configPath;
    configPathEl.title = `打开配置目录：${configDir || config.configPath}`;
    runtimePortEl.textContent = config.runtimePort ? String(config.runtimePort) : "未运行";

    alwaysOnTopCheckbox.checked = config.alwaysOnTop ?? true;
    autoDismissDoneCheckbox.checked = config.doneLightAutoDismiss ?? false;
    if (autoCleanupStaleCacheCheckbox) {
      autoCleanupStaleCacheCheckbox.checked = config.autoCleanupStaleCache ?? false;
    }
    if (autoUpdateCheckbox) {
      autoUpdateCheckbox.checked = config.autoUpdateEnabled ?? true;
    }
    if (newsBaseUrlInput) {
      newsBaseUrlInput.value = config.newsBaseUrl || "";
    }
    if (proxyUrlInput) {
      proxyUrlInput.value = config.proxyUrl || "";
    }
    renderSshTargets(config.remoteSshTargets || []);
    originAliasesInput.value = formatOriginAliases(config.originAliases || []);
    remoteCodexViaSshCheckbox.checked = config.remoteCodexViaSsh ?? true;
    httpTokenEl.textContent = config.httpToken || "未启用";

    notificationsEnabledCheckbox.checked = config.notificationsEnabled ?? false;
    notifyWaitingCheckbox.checked = config.notifyOnWaiting ?? true;
    notifyDoneCheckbox.checked = config.notifyOnDone ?? false;
    syncNotificationOptions();

    codexManualPathsInput.value = (config.codexManualPaths ?? []).join("\n");

    // Version and update check should not wait on slow diagnostics / remote probes.
    await loadAppVersion();
    void checkForUpdates(false);

    await Promise.allSettled([refreshDiagnostics(), refreshRemoteSetup()]);
    setStatus("");
    markClean();
  } catch (error) {
    setStatus(String(error), true);
    void loadAppVersion();
  } finally {
    setBusy(false);
  }
}

async function saveSettings() {
  const httpPort = parsePort();
  if (httpPort === false) return;

  setBusy(true);

  try {
    const result = await invoke("save_app_config_command", {
      update: {
        httpBind: getHttpBind(),
        httpPort,
        alwaysOnTop: alwaysOnTopCheckbox.checked,
        doneLightAutoDismiss: autoDismissDoneCheckbox.checked,
        notificationsEnabled: notificationsEnabledCheckbox.checked,
        notifyOnWaiting: notifyWaitingCheckbox.checked,
        notifyOnDone: notifyDoneCheckbox.checked,
        codexManualPaths: parseCodexManualPaths(),
        remoteSshTargets: collectSshTargets(),
        remoteCodexViaSsh: remoteCodexViaSshCheckbox.checked,
        originAliases: parseOriginAliases(),
        autoCleanupStaleCache: autoCleanupStaleCacheCheckbox?.checked ?? false,
        newsBaseUrl: newsBaseUrlInput ? newsBaseUrlInput.value : "",
        proxyUrl: proxyUrlInput ? proxyUrlInput.value : "",
      },
    });

    await invoke("set_always_on_top", { enabled: alwaysOnTopCheckbox.checked });
    await refreshDiagnostics();
    await refreshRemoteSetup();

    if (result?.runtimePort) {
      runtimePortEl.textContent = String(result.runtimePort);
    }

    setStatus(
      result?.httpReloaded
        ? "已保存，HTTP 服务已热重载。"
        : "已保存。Codex 监控器将在约 1 秒后重载路径变更。",
    );
    markClean();
  } catch (error) {
    setStatus(String(error), true);
  } finally {
    setBusy(false);
  }
}

async function runCacheCleanupNow() {
  if (!invoke) return;

  runCacheCleanupButton.disabled = true;
  setCacheCleanupStatus("正在清理旧缓存…");

  try {
    const report = await invoke("run_cache_cleanup_command");
    const changed =
      (report?.logFilesTrimmed || 0) +
      (report?.filesRemoved || 0) +
      (report?.directoriesRemoved || 0) +
      (report?.logLinesRemoved || 0);

    const message =
      changed > 0
        ? `已清理：修剪 ${report.logFilesTrimmed} 个日志文件，删除 ${report.logLinesRemoved} 行旧记录，移除 ${report.filesRemoved} 个过期文件。`
        : "没有发现超过 30 天的旧缓存。";

    setCacheCleanupStatus(message, true);
    setStatus(message);
    await refreshDiagnostics();
  } catch (error) {
    const message = String(error);
    setCacheCleanupStatus(message, false);
    setStatus(message, true);
  } finally {
    runCacheCleanupButton.disabled = false;
  }
}

function setCacheCleanupStatus(message, ok) {
  if (!cacheCleanupStatusEl) return;
  cacheCleanupStatusEl.textContent = message || "";
  cacheCleanupStatusEl.classList.remove("ok", "error");
  if (ok === true) {
    cacheCleanupStatusEl.classList.add("ok");
  } else if (ok === false) {
    cacheCleanupStatusEl.classList.add("error");
  }
}

async function loadAppVersion() {
  if (!appVersionEl) return;

  const formatVersion = (value) => (value ? `v${String(value).replace(/^v/i, "")}` : null);

  try {
    const appVersion = await window.__TAURI__?.app?.getVersion?.();
    const formatted = formatVersion(appVersion);
    if (formatted) {
      appVersionEl.textContent = formatted;
      return;
    }
  } catch (error) {
    console.debug("loadAppVersion:getVersion", error);
  }

  try {
    if (!invoke) {
      appVersionEl.textContent = "不可用";
      return;
    }

    const version = await invoke("get_app_version");
    const formatted = formatVersion(version);
    appVersionEl.textContent = formatted || "未知";
  } catch (error) {
    appVersionEl.textContent = "读取失败";
    console.debug("loadAppVersion", error);
  }
}

let updateCheck = 0;
async function checkForUpdates(manual) {
  const ticket = ++updateCheck;
  if (manual) {
    setBusy(true);
    reportUpdate("正在检查更新…", null);
  }

  try {
    const update = await invoke("check_for_update");
    if (ticket !== updateCheck) return null;
    if (update) {
      showUpdateAvailable(update);
      if (manual) {
        reportUpdate(`发现新版本 ${update.version}`, true);
      }
      return update;
    }

    pendingUpdate = null;
    updateCardEl.hidden = true;
    if (manual) {
      reportUpdate("当前已是最新版本", true);
    } else {
      reportUpdate("");
    }
    return null;
  } catch (error) {
    if (manual && ticket === updateCheck) {
      reportUpdate(String(error), false);
    }
    return null;
  } finally {
    if (manual) {
      setBusy(false);
    }
  }
}

function showUpdateAvailable(update) {
  if (!update?.version) return;

  pendingUpdate = update;
  updateCardEl.hidden = false;
  updateVersionEl.textContent = `v${update.version}`;
  updateNotesEl.textContent =
    update.notes?.trim() || "此版本已发布，建议更新以获得最新修复与功能。";
  updateProgressWrapEl.hidden = true;
  installUpdateButton.disabled = false;
  installUpdateButton.textContent = "立即更新并重启";

  if (
    appVersionEl &&
    (appVersionEl.textContent === "—" ||
      appVersionEl.textContent === "读取失败" ||
      appVersionEl.textContent === "未知") &&
    update.currentVersion
  ) {
    appVersionEl.textContent = `v${update.currentVersion}`;
  }
}

async function installUpdate() {
  if (!pendingUpdate) {
    reportUpdate("没有可安装的更新", false);
    return;
  }

  const confirmed = confirm(
    `将下载并安装 v${pendingUpdate.version}，安装完成后应用会自动重启。\n\n` +
      "Windows 可能会弹出 UAC 安装提示，请留意任务栏。\n\n确定继续？",
  );
  if (!confirmed) return;

  setBusy(true);
  installUpdateButton.disabled = true;
  installUpdateButton.textContent = "正在更新…";
  updateProgressWrapEl.hidden = false;
  renderUpdateProgress({ downloaded: 0, total: null, phase: "downloading" });
  reportUpdate("正在下载更新包…", null);

  try {
    await invoke("download_and_install_update");
    reportUpdate("安装完成，正在重启…", true);
  } catch (error) {
    const message = String(error);
    reportUpdate(message, false);
    installUpdateButton.disabled = false;
    installUpdateButton.textContent = "立即更新并重启";
    void refreshDiagnostics();
  } finally {
    setBusy(false);
  }
}

function renderUpdateProgress(progress) {
  if (!progress) return;

  updateProgressWrapEl.hidden = false;

  if (progress.phase === "deferred") {
    updateProgressWrapEl.hidden = true;
    reportUpdate("已推迟自动安装，空闲后再检查。", null);
    return;
  }

  if (progress.phase === "installing") {
    updateProgressFillEl.style.width = "100%";
    updateProgressTextEl.textContent = "下载完成，正在安装…";
    reportUpdate("正在安装更新…（如有 UAC 提示请允许）", null);
    return;
  }

  const downloaded = Number(progress.downloaded) || 0;
  const total = progress.total ? Number(progress.total) : null;

  if (total && total > 0) {
    const percent = Math.min(100, Math.round((downloaded / total) * 100));
    updateProgressFillEl.style.width = `${percent}%`;
    updateProgressTextEl.textContent = `已下载 ${formatBytes(downloaded)} / ${formatBytes(total)} (${percent}%)`;
  } else {
    updateProgressFillEl.style.width = "35%";
    updateProgressTextEl.textContent = `已下载 ${formatBytes(downloaded)}`;
  }
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function reportUpdate(message, ok) {
  setUpdateStatus(message, ok);
  setStatus(message, ok === false);
}

function renderSshTargets(targets) {
  sshTargetsListEl.replaceChildren();
  targets.forEach((entry) => addSshTargetRow(entry));
  syncSshTargetEmptyState();
}

function formatOriginAliases(entries) {
  return entries
    .map((entry) => `${entry.key}=${entry.alias}`)
    .join("\n");
}

function parseOriginAliases() {
  return originAliasesInput.value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const index = line.indexOf("=");
      if (index <= 0) return null;
      return {
        key: line.slice(0, index).trim(),
        alias: line.slice(index + 1).trim(),
      };
    })
    .filter(Boolean);
}

function addSshTargetRow(
  entry = { target: "", identityFile: null, label: null, passphrase: null },
) {
  removeSshTargetEmptyState();
  const row = document.createElement("div");
  row.className = "ssh-target-row";

  const targetField = document.createElement("label");
  targetField.className = "field";
  targetField.innerHTML = "<span>SSH 目标</span>";
  const targetInput = document.createElement("input");
  targetInput.type = "text";
  targetInput.dataset.field = "target";
  targetInput.placeholder = "user@192.168.1.10";
  targetInput.value = entry.target || "";
  targetField.appendChild(targetInput);

  const identityField = document.createElement("label");
  identityField.className = "field";
  identityField.innerHTML = "<span>私钥路径</span>";
  const identityRow = document.createElement("div");
  identityRow.className = "identity-path-row";
  const identityInput = document.createElement("input");
  identityInput.type = "text";
  identityInput.dataset.field = "identity";
  identityInput.placeholder = "~/.ssh/id_ed25519";
  identityInput.value = entry.identityFile || "";
  const browseButton = document.createElement("button");
  browseButton.type = "button";
  browseButton.textContent = "浏览…";
  browseButton.addEventListener("click", () => pickSshPrivateKeyForRow(identityInput));
  identityRow.append(identityInput, browseButton);
  identityField.appendChild(identityRow);

  const passphraseField = document.createElement("label");
  passphraseField.className = "field";
  passphraseField.innerHTML =
    "<span>私钥口令（可选）</span><small>用于解锁私钥文件，不是 SSH 登录密码</small>";
  const passphraseInput = document.createElement("input");
  passphraseInput.type = "password";
  passphraseInput.dataset.field = "passphrase";
  passphraseInput.placeholder = "私钥未设口令可留空";
  passphraseInput.value = entry.passphrase || "";
  passphraseInput.autocomplete = "off";
  passphraseField.appendChild(passphraseInput);

  const labelField = document.createElement("label");
  labelField.className = "field";
  labelField.innerHTML = "<span>显示别名（可选）</span>";
  const labelInput = document.createElement("input");
  labelInput.type = "text";
  labelInput.dataset.field = "label";
  labelInput.placeholder = "实验室服务器";
  labelInput.value = entry.label || "";
  labelField.appendChild(labelInput);

  const actions = document.createElement("div");
  actions.className = "ssh-target-actions";

  const testButton = document.createElement("button");
  testButton.type = "button";
  testButton.textContent = "测试";
  testButton.addEventListener("click", () =>
    testSshConnection(row, testButton),
  );

  const copyPubkeyButton = document.createElement("button");
  copyPubkeyButton.type = "button";
  copyPubkeyButton.textContent = "复制公钥";
  copyPubkeyButton.addEventListener("click", () =>
    copySshPublicKey(identityInput.value.trim()),
  );

  const removeButton = document.createElement("button");
  removeButton.type = "button";
  removeButton.className = "danger";
  removeButton.textContent = "删除";
  removeButton.addEventListener("click", () => {
    row.remove();
    syncSshTargetEmptyState();
  });

  const status = document.createElement("output");
  status.className = "status-badge ssh-row-status";
  status.setAttribute("aria-live", "polite");

  actions.append(testButton, copyPubkeyButton, removeButton, status);
  row.append(targetField, identityField, passphraseField, labelField, actions);
  sshTargetsListEl.appendChild(row);
  return row;
}

function syncSshTargetEmptyState() {
  if (sshTargetsListEl.querySelector(".ssh-target-row")) {
    removeSshTargetEmptyState();
    return;
  }

  if (sshTargetsListEl.querySelector(".ssh-target-empty")) {
    return;
  }

  const empty = document.createElement("div");
  empty.className = "ssh-target-empty";
  empty.textContent = "尚未添加 SSH 主机。点击下方按钮添加后再测试连接。";
  sshTargetsListEl.appendChild(empty);
}

function removeSshTargetEmptyState() {
  sshTargetsListEl.querySelector(".ssh-target-empty")?.remove();
}

function collectSshTargets() {
  return [...sshTargetsListEl.querySelectorAll(".ssh-target-row")]
    .map((row) => {
      const target = row.querySelector('[data-field="target"]')?.value.trim();
      const identityFile = row.querySelector('[data-field="identity"]')?.value.trim();
      const passphrase = row.querySelector('[data-field="passphrase"]')?.value.trim();
      const label = row.querySelector('[data-field="label"]')?.value.trim();
      if (!target) return null;
      return {
        target,
        identityFile: identityFile || null,
        passphrase: passphrase || null,
        label: label || null,
      };
    })
    .filter(Boolean);
}

async function pickSshPrivateKeyForRow(input) {
  try {
    const picked = await invoke("pick_ssh_private_key");
    if (picked) {
      input.value = picked;
      setStatus("已选择私钥文件。");
    }
  } catch (error) {
    setStatus(String(error), true);
  }
}

async function copySshPublicKey(identityPath) {
  if (!identityPath) {
    setStatus("请先填写或选择私钥路径。", true);
    return;
  }

  try {
    const content = await invoke("read_ssh_public_key", { identityPath });
    await navigator.clipboard.writeText(content);
    setStatus("公钥已复制，可粘贴到远程 authorized_keys。");
  } catch (error) {
    setStatus(String(error), true);
  }
}

async function loadSshSetupGuide() {
  try {
    const guide = await invoke("get_ssh_setup_guide");
    const generateEl = document.getElementById("ssh-guide-generate");
    const copyIdEl = document.getElementById("ssh-guide-copy-id");
    const agentWinEl = document.getElementById("ssh-guide-agent-windows");
    const agentWslEl = document.getElementById("ssh-guide-agent-wsl");
    if (generateEl) generateEl.textContent = guide.generateKeyCommand;
    if (copyIdEl) copyIdEl.textContent = guide.copyKeyCommandTemplate;
    if (agentWinEl) {
      agentWinEl.textContent = `# Windows PowerShell\n${(guide.windowsAgentCommands || []).join("\n")}`;
    }
    if (agentWslEl) {
      agentWslEl.textContent = `# WSL / Linux\n${(guide.wslAgentCommands || []).join("\n")}`;
    }
  } catch (error) {
    console.debug("loadSshSetupGuide", error);
  }
}

async function refreshSshDiscovery() {
  if (!sshDiscoveryBannerEl) return;

  try {
    const candidates = await invoke("discover_ssh_key_candidates");
    renderSshDiscoveryBanner(candidates);
  } catch (error) {
    console.debug("refreshSshDiscovery", error);
    sshDiscoveryBannerEl.hidden = true;
  }
}

function renderSshDiscoveryBanner(candidates) {
  if (!sshDiscoveryBannerEl) return;
  sshDiscoveryBannerEl.replaceChildren();

  if (!Array.isArray(candidates) || candidates.length === 0) {
    sshDiscoveryBannerEl.hidden = true;
    return;
  }

  sshDiscoveryBannerEl.hidden = false;
  const title = document.createElement("p");
  title.className = "ssh-discovery-title";
  title.textContent = "检测到本机或 WSL 已配置的 SSH 私钥，是否导入到 Deva Light？";

  const list = document.createElement("div");
  list.className = "ssh-discovery-list";

  for (const candidate of candidates) {
    const item = document.createElement("div");
    item.className = "ssh-discovery-item";

    const meta = document.createElement("div");
    meta.className = "ssh-discovery-meta";
    meta.innerHTML = `<strong>${candidate.sourceLabel}</strong><span class="mono">${candidate.displayPath}</span>`;

    const hostHint =
      candidate.hosts?.length > 0
        ? ` · 已配置主机：${candidate.hosts.map((host) => host.hostAlias).join(", ")}`
        : "";
    const hint = document.createElement("p");
    hint.className = "field-hint";
    hint.textContent = `完整路径：${candidate.identityPath}${hostHint}`;

    const actions = document.createElement("div");
    actions.className = "ssh-discovery-actions";
    const useButton = document.createElement("button");
    useButton.type = "button";
    useButton.textContent = "导入配置";
    useButton.addEventListener("click", () => applySshDiscoveryCandidate(candidate));

    const dismissButton = document.createElement("button");
    dismissButton.type = "button";
    dismissButton.className = "ghost";
    dismissButton.textContent = "不再提示";
    dismissButton.addEventListener("click", () =>
      dismissSshDiscoveryCandidate(candidate.id),
    );

    actions.append(useButton, dismissButton);
    item.append(meta, hint, actions);
    list.appendChild(item);
  }

  sshDiscoveryBannerEl.append(title, list);
}

function applySshDiscoveryCandidate(candidate) {
  const hosts = candidate.hosts || [];
  if (hosts.length === 0) {
    const emptyRow = sshTargetsListEl.querySelector(".ssh-target-row");
    const targetInput = emptyRow?.querySelector('[data-field="target"]');
    const identityInput = emptyRow?.querySelector('[data-field="identity"]');
    if (targetInput && !targetInput.value.trim()) {
      identityInput.value = candidate.identityPath;
      setStatus(`已填入私钥路径（${candidate.sourceLabel}），请补充 SSH 目标后测试。`);
      void dismissSshDiscoveryCandidate(candidate.id);
      return;
    }
    addSshTargetRow({ identityFile: candidate.identityPath });
    setStatus(`已添加 ${candidate.sourceLabel} 私钥，请填写 SSH 目标。`);
    void dismissSshDiscoveryCandidate(candidate.id);
    return;
  }

  for (const host of hosts) {
    addSshTargetRow({
      target: host.target,
      identityFile: host.identityFile || candidate.identityPath,
      label: host.hostAlias,
    });
  }
  setStatus(`已导入 ${hosts.length} 个 SSH 主机（${candidate.sourceLabel}）。`);
  void dismissSshDiscoveryCandidate(candidate.id);
  sshDiscoveryBannerEl.hidden = true;
}

async function dismissSshDiscoveryCandidate(candidateId) {
  try {
    await invoke("dismiss_ssh_discovery", { candidateId });
    await refreshSshDiscovery();
  } catch (error) {
    console.debug("dismissSshDiscoveryCandidate", error);
  }
}

async function testSshConnection(row, button) {
  const sshTarget = row.querySelector('[data-field="target"]')?.value.trim();
  const sshIdentityFile = row.querySelector('[data-field="identity"]')?.value.trim();
  const sshPassphrase = row.querySelector('[data-field="passphrase"]')?.value.trim();

  if (!sshTarget) {
    setStatus("请先填写 SSH 目标。", true);
    return;
  }

  const statusEl = button.parentElement.querySelector(".ssh-row-status");
  button.disabled = true;
  statusEl.textContent = "测试中…";
  statusEl.classList.remove("ok", "error");

  try {
    const result = await invoke("test_ssh_connection", {
      sshTarget,
      sshIdentityFile: sshIdentityFile || null,
      sshPassphrase: sshPassphrase || null,
    });

    statusEl.textContent = result?.message || "测试完成";
    statusEl.classList.toggle("ok", Boolean(result?.ok));
    statusEl.classList.toggle("error", result?.ok === false);
    if (result?.codexPath) {
      sshCodexPathEl.textContent = result.codexPath;
    }
  } catch (error) {
    statusEl.textContent = String(error);
    statusEl.classList.add("error");
  } finally {
    button.disabled = false;
  }
}

async function closeSettings() {
  try {
    await invoke("hide_settings");
  } catch {
    await currentWindow?.hide?.();
    await currentWindow?.close?.();
  }
}

async function openConfigDir() {
  try {
    await invoke("open_config_dir");
  } catch (error) {
    setStatus(String(error), true);
  }
}

function parentDir(filePath) {
  if (!filePath) return "";
  const normalized = String(filePath).replace(/[\\/]+$/, "");
  const index = Math.max(normalized.lastIndexOf("/"), normalized.lastIndexOf("\\"));
  if (index <= 0) return normalized;
  return normalized.slice(0, index);
}

async function installIntegration() {
  setBusy(true);
  try {
    await invoke("install_hooks_command");
    setStatus("Claude 集成已安装。请重启 Claude Code 以生效。");
  } catch (error) {
    setStatus(String(error), true);
  } finally {
    setBusy(false);
  }
}

async function installCursorIntegration() {
  setBusy(true);
  try {
    await invoke("install_cursor_hooks_command");
    setStatus("Cursor 集成已安装。请重启 Cursor 以生效。");
  } catch (error) {
    setStatus(String(error), true);
  } finally {
    setBusy(false);
  }
}

async function removeIntegration() {
  const confirmed = confirm(
    "确定要移除 Claude Code 与 Cursor 的 Deva Light 钩子并删除辅助程序吗？",
  );
  if (!confirmed) return;

  setBusy(true);
  try {
    await invoke("remove_hooks_command");
    setStatus("全部集成已移除。请重启 Claude Code / Cursor 以生效。");
  } catch (error) {
    setStatus(String(error), true);
  } finally {
    setBusy(false);
  }
}

async function prepareUninstall() {
  const choice = confirm(
    "选择卸载清理模式：\n\n" +
      "点击「确定」进行完整清理（删除所有配置文件）\n" +
      "点击「取消」保留配置（仅移除钩子和运行时文件）\n\n" +
      "推荐：完整清理以彻底删除。",
  );

  const keepConfig = !choice;
  const finalConfirm = confirm(
    keepConfig
      ? "这将移除 Claude 钩子和运行时文件，但保留 config.json 以便将来重新安装。\n\n确定继续？"
      : "这将完全删除所有 Deva Light 数据，包括钩子、配置和日志。\n\n确定继续？",
  );

  if (!finalConfirm) return;

  setBusy(true);
  try {
    await invoke("prepare_uninstall", { keepConfig });
    setStatus(
      keepConfig
        ? "部分清理完成。现在可以卸载应用。配置文件已保留以便重新安装。"
        : "完整清理完成。请在设置中重新点击「安装 Claude 集成」和「安装 Cursor 集成」，然后重启 Claude Code / Cursor。",
    );
  } catch (error) {
    setStatus(String(error), true);
  } finally {
    setBusy(false);
  }
}

async function refreshRemoteSetup() {
  try {
    const remote = await invoke("get_remote_setup_info");
    httpTokenEl.textContent = remote?.httpToken || "未启用";
    localAddressesEl.textContent =
      remote?.localAddresses?.join(", ") || remote?.primaryHost || "未检测到";
    remoteInstallCommand.value =
      remote?.curlInstallCommand || remote?.installCommand || "";
    const sshPaths = (remote?.sshTargets || [])
      .map((entry) => entry.sshCodexPath)
      .filter(Boolean);
    sshCodexPathEl.textContent =
      sshPaths.join("\n") || remote?.sshCodexPath || "未检测到（请先测试 SSH 连接）";
    copySshCommandButton.disabled = !remote?.sshInstallCommand;
    window.__lastRemoteSetup = remote;
  } catch (error) {
    localAddressesEl.textContent = String(error);
    remoteInstallCommand.value = "";
  }
}

async function copyInstallCommand() {
  const text = remoteInstallCommand.value.trim();
  if (!text) {
    setStatus("安装命令不可用。请先启用局域网转发并刷新远程信息。", true);
    return;
  }
  if (navigator.clipboard) {
    await navigator.clipboard.writeText(text);
    setStatus("Ubuntu 安装命令已复制。");
  }
}

async function copySshCommand() {
  const text = window.__lastRemoteSetup?.sshInstallCommand;
  if (!text) {
    setStatus("请填写 SSH 目标并刷新远程信息。", true);
    return;
  }
  if (navigator.clipboard) {
    await navigator.clipboard.writeText(text);
    setStatus("SSH 安装命令已复制。");
  }
}

async function regenerateToken() {
  const confirmed = confirm("重新生成 Token 后，远程 hook 需要重新安装。确定继续？");
  if (!confirmed) return;

  setBusy(true);
  try {
    const httpPort = parsePort();
    if (httpPort === false) return;

    const result = await invoke("save_app_config_command", {
      update: {
        httpBind: getHttpBind(),
        httpPort,
        remoteSshTargets: collectSshTargets(),
        remoteCodexViaSsh: remoteCodexViaSshCheckbox.checked,
        originAliases: parseOriginAliases(),
        regenerateHttpToken: true,
      },
    });
    await refreshRemoteSetup();
    if (result?.runtimePort) {
      runtimePortEl.textContent = String(result.runtimePort);
    }
    setStatus(
      result?.httpReloaded
        ? "Token 已重新生成，HTTP 服务已热重载。请重新安装远程 hook。"
        : "Token 已重新生成。请重新安装远程 hook。",
    );
  } catch (error) {
    setStatus(String(error), true);
  } finally {
    setBusy(false);
  }
}

async function refreshDiagnostics() {
  const diagnostics = await invoke("get_diagnostics");
  lastDiagnostics = diagnostics;

  renderPathList(
    codexDetectedPaths,
    diagnostics?.codexSessionsPaths,
    "当前无可用的 Codex 会话路径。",
  );
  renderPathList(
    codexMissingPaths,
    diagnostics?.codexMissingPaths,
    "无缺失路径。",
  );
  renderDiagnosticsPaths(diagnostics);
  renderRecentLog(diagnostics?.recentLog || "(空)");
}

function renderRecentLog(text) {
  recentLog.textContent = text;
  requestAnimationFrame(() => {
    recentLog.scrollTop = recentLog.scrollHeight;
  });
}

function renderDiagnosticsPaths(diagnostics) {
  diagnosticsPathsEl.replaceChildren();
  if (!diagnostics) return;

  const entries = [
    ["配置目录", diagnostics.configDir],
    ["运行时", diagnostics.runtimePath],
    ["锁文件", diagnostics.lockPath],
    ["日志文件", diagnostics.logPath],
    ["Claude 设置", diagnostics.claudeSettingsPath],
    ["钩子程序", diagnostics.hookBinaryPath],
  ];

  for (const [label, path] of entries) {
    if (!path) continue;

    const row = document.createElement("div");
    row.className = "diagnostics-path-row";

    const term = document.createElement("dt");
    term.textContent = label;

    const value = document.createElement("dd");
    const link = document.createElement("button");
    link.type = "button";
    link.className = "path-link";
    link.textContent = path;
    link.title = `打开：${path}`;
    link.addEventListener("click", () => openPathInExplorer(path));
    value.appendChild(link);

    row.append(term, value);
    diagnosticsPathsEl.appendChild(row);
  }
}

async function openPathInExplorer(path) {
  try {
    await invoke("open_path_in_explorer", { path });
  } catch (error) {
    setStatus(String(error), true);
  }
}

async function copyDiagnostics() {
  if (!lastDiagnostics) {
    await refreshDiagnostics();
  }

  const text = diagnosticsText(lastDiagnostics);
  if (navigator.clipboard) {
    await navigator.clipboard.writeText(text);
    setStatus("诊断信息已复制。");
    return;
  }

  setStatus("此窗口无法访问剪贴板。", true);
}

async function openAppLog() {
  try {
    await invoke("open_config_dir");
  } catch (error) {
    setStatus(String(error), true);
  }
}

function parsePort() {
  const value = portInput.value.trim();
  if (!value) return null;

  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    setStatus("端口必须为空或 1~65535 之间的整数。", true);
    portInput.focus();
    return false;
  }

  return port;
}

function parseCodexManualPaths() {
  const values = codexManualPathsInput.value
    .split(/\r?\n/)
    .map((value) => value.trim())
    .filter(Boolean);

  return [...new Set(values)];
}

function renderPathList(container, values, emptyLabel) {
  container.replaceChildren();

  const items = Array.isArray(values) && values.length > 0 ? values : [emptyLabel];
  for (const value of items) {
    const item = document.createElement("li");
    item.textContent = value;
    if (!Array.isArray(values) || values.length === 0) {
      item.classList.add("empty");
    }
    container.appendChild(item);
  }
}

function diagnosticsText(diagnostics) {
  if (!diagnostics) {
    return "诊断信息不可用。";
  }

  const codexSessionPaths = Array.isArray(diagnostics.codexSessionsPaths)
    ? diagnostics.codexSessionsPaths
    : [diagnostics.codexSessionsPath].filter(Boolean);
  const codexMissingPathsList = Array.isArray(diagnostics.codexMissingPaths)
    ? diagnostics.codexMissingPaths
    : [];
  const codexManualPaths = Array.isArray(diagnostics.codexManualPaths)
    ? diagnostics.codexManualPaths
    : [];
  const providerCapabilities = Array.isArray(diagnostics.providerCapabilities)
    ? diagnostics.providerCapabilities
    : [];

  return [
    "Deva Light 诊断信息",
    "",
    `配置目录: ${diagnostics.configDir}`,
    `运行时: ${diagnostics.runtimePath}`,
    `锁文件: ${diagnostics.lockPath}`,
    `日志: ${diagnostics.logPath}`,
    `Claude 设置: ${diagnostics.claudeSettingsPath}`,
    `钩子程序: ${diagnostics.hookBinaryPath}`,
    `Codex 会话: ${codexSessionPaths[0] || "(无)"}`,
    ...codexSessionPaths.slice(1).map((path) => `  - ${path}`),
    `Codex 自定义: ${codexManualPaths[0] || "(无)"}`,
    ...codexManualPaths.slice(1).map((path) => `  - ${path}`),
    `Codex 缺失: ${codexMissingPathsList[0] || "(无)"}`,
    ...codexMissingPathsList.slice(1).map((path) => `  - ${path}`),
    "",
    `钩子已安装: ${diagnostics.hooksInstalled}`,
    `Claude hooks: ${diagnostics.claudeHooksInstalled}`,
    `Cursor hooks: ${diagnostics.cursorHooksInstalled}`,
    `钩子程序存在: ${diagnostics.hookBinaryExists}`,
    `运行时存在: ${diagnostics.runtimeExists}`,
    `灯组数量: ${diagnostics.lightCount}`,
    "Provider 能力:",
    ...(providerCapabilities.length
      ? providerCapabilities.map(formatProviderCapability)
      : ["  - (无)"]),
    "",
    "最近日志:",
    diagnostics.recentLog || "(空)",
  ].join("\n");
}

function formatProviderCapability(entry) {
  const caps = entry.capabilities || {};
  const enabled = Object.entries(caps)
    .filter(([, value]) => value === true)
    .map(([key]) => key)
    .join(", ");
  return `  - ${entry.provider}: ${enabled || "none"}`;
}

function setControlDisabled(element, disabled) {
  if (element) {
    element.disabled = disabled;
  }
}

function setBusy(isBusy) {
  setControlDisabled(saveButton, isBusy);
  setControlDisabled(installIntegrationButton, isBusy);
  setControlDisabled(installCursorIntegrationButton, isBusy);
  setControlDisabled(removeIntegrationButton, isBusy);
  setControlDisabled(prepareUninstallButton, isBusy);
  setControlDisabled(refreshDiagnosticsButton, isBusy);
  setControlDisabled(copyDiagnosticsButton, isBusy);
  setControlDisabled(openAppLogButton, isBusy);
  setControlDisabled(portInput, isBusy);
  setControlDisabled(codexManualPathsInput, isBusy);
  setControlDisabled(alwaysOnTopCheckbox, isBusy);
  setControlDisabled(autoDismissDoneCheckbox, isBusy);
  setControlDisabled(notificationsEnabledCheckbox, isBusy);
  setControlDisabled(notifyWaitingCheckbox, isBusy);
  setControlDisabled(notifyDoneCheckbox, isBusy);
  setControlDisabled(originAliasesInput, isBusy);
  setControlDisabled(remoteCodexViaSshCheckbox, isBusy);
  setControlDisabled(addSshTargetButton, isBusy);
  setControlDisabled(refreshRemoteButton, isBusy);
  setControlDisabled(copyInstallCommandButton, isBusy);
  setControlDisabled(copySshCommandButton, isBusy);
  setControlDisabled(regenerateTokenButton, isBusy);
  setControlDisabled(checkUpdateButton, isBusy);

  document.querySelectorAll('input[name="http-bind"]').forEach((input) => {
    input.disabled = isBusy;
  });
  sshTargetsListEl?.querySelectorAll("input, button").forEach((element) => {
    element.disabled = isBusy;
  });

  if (installUpdateButton) {
    installUpdateButton.disabled = isBusy || !pendingUpdate;
  }
}

function setStatus(message, isError = false) {
  if (!statusEl) return;
  statusEl.textContent = message || "";
  statusEl.classList.toggle("error", isError);
}

function setUpdateStatus(message, ok) {
  if (!updateStatusEl) return;
  updateStatusEl.textContent = message || "";
  updateStatusEl.classList.remove("ok", "error");
  if (ok === true) updateStatusEl.classList.add("ok");
  if (ok === false) updateStatusEl.classList.add("error");
}

const collectorResult = document.getElementById("collector-result");
let configuringCollector = false;

function line(label, value, className = "collector-line") {
  const row = document.createElement("div");
  row.className = className;
  const name = document.createElement("span");
  const detail = document.createElement("span");
  name.textContent = label;
  detail.textContent = value;
  row.append(name, detail);
  return row;
}

function collectorDetails(title) {
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = title;
  details.append(summary);
  return details;
}

function collectorSection(entry) {
  const section = document.createElement("section");
  section.className = "collector-entry";
  const mode = { collector: "已连接", fallback: "UNC 备用监听", offline: "失联", starting: "连接中" };
  const heading = line(entry.distro, mode[entry.mode], "collector-heading");
  heading.dataset.mode = entry.mode;
  const diagnostics = collectorDetails("运行诊断");
  const management = collectorDetails("组件管理");
  diagnostics.append(
    line("解析异常", entry.errors), line("重新连接", entry.reconnects),
    line("最近同步", entry.last ? new Date(entry.last).toLocaleTimeString() : "等待同步"),
  );
  for (const record of [...entry.recent].reverse()) {
    const [at, tool, state] = record.split(" ");
    diagnostics.append(line(tool + " · " + state, new Date(Number(at)).toLocaleTimeString()));
  }
  const actions = document.createElement("div");
  for (const [action, text] of [["install", "安装 / 修复"], ["rollback", "回滚"], ["remove", "卸载组件"]]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.className = action === "install" ? "primary" : action === "remove" ? "danger" : "";
    button.disabled = entry.mode === "offline";
    button.onclick = async () => {
      if (configuringCollector) return;
      configuringCollector = true;
      collectorResult.textContent = "正在配置 " + entry.distro;
      try {
        await invoke("configure_collector", { distro: entry.distro, action });
        collectorResult.textContent = text + "成功。状态将在数秒内更新，请重新加载 OpenCode。";
      } catch (error) {
        collectorResult.textContent = String(error);
      } finally {
        configuringCollector = false;
        void refreshCollectors();
      }
    };
    (action === "install" ? actions : management).appendChild(button);
  }
  section.append(heading);
  if (entry.outdated) section.append(line("重连提醒", "请安装 / 修复，再在 OpenCode 执行 /reload"));
  section.append(
    line("OpenCode", entry.clients ? entry.clients + " 个终端" : "暂无连接"),
    line("Codex", entry.codex ? "监听中" : "未连接"), actions, diagnostics, management);
  return section;
}

async function refreshCollectors() {
  if (!invoke || configuringCollector) return;
  try {
    const entries = await invoke("collector_health");
    if (!Array.isArray(entries) || configuringCollector) return;
    document.querySelector('[data-panel="wsl"]').hidden = false;
    document.getElementById("collector-card").hidden = false;
    const list = document.getElementById("collector-list");
    entries.sort((a,b) => a.distro.localeCompare(b.distro));
    const key = JSON.stringify(entries);
    if (list.signature === key || list.querySelector("button:active")) return;
    list.signature = key;
    const expanded = [...list.querySelectorAll("details")].map(d=>d.open);
    list.replaceChildren(...entries.map(collectorSection));
    list.querySelectorAll("details").forEach((d,i)=>{ d.open = !!expanded[i]; });
    if (!entries.length) list.textContent = "启动 WSL 后，这里会自动显示正在运行的发行版。";
  } catch (error) {
    collectorResult.textContent = String(error);
  }
}
void refreshCollectors();

document.getElementById("collector-refresh").onclick = refreshCollectors;
document.getElementById("collector-copy").onclick = async () => {
  try {
    const entries = await invoke("collector_health");
    const report = entries.map(({ distro, ...metadata }, index) => ({ ...metadata, distro: index + 1 }));
    await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
    collectorResult.textContent = "已复制，不含路径、发行版名称、会话 ID 或对话内容。";
  } catch (error) {
    collectorResult.textContent = String(error);
  }
};
setInterval(() => {
  if (!document.hidden && activePanel === "wsl") void refreshCollectors();
}, 4000);

import("./icons.js").then(({icon})=>{
  for (const item of document.querySelectorAll(".nav-item")) item.prepend(icon(item.dataset.panel));
});
