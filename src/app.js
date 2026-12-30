import { acknowledge, flashing, retrying, syncRetries } from "./retry.js";
import { icon } from "./icons.js";
import { watchAgents } from "./hover.js";
import {
  createDrawer,
  measureName,
  updateProjectDrawer,
  updateDrawer,
  showProjectDrawer,
  showDrawer,
  hideDrawer,
  getBadgeText,
  shouldShowBadge,
  isDrawerOpen,
  getDrawerMode,
  getCurrentDrawerProjectId,
} from "./drawer.js";

const tauriEvent = window.__TAURI__?.event;
const tauriCore = window.__TAURI__?.core;
const currentWindow =
  window.__TAURI__?.window?.getCurrentWindow?.() ??
  window.__TAURI__?.webviewWindow?.getCurrentWebviewWindow?.();

let lights = [];
let displayMode = "parallel";
let compactFocusProjectId = null;
const lightElements = new Map();
let lastWindowSize = { width: 0, height: 0 };
let resizeFrame = 0;
let resizeRevision = 0;
const uiConfigReady = loadUiConfig();
const WINDOW_GUTTER_X = 36;
const WINDOW_GUTTER_Y = 0;
const MENU_EDGE_GUTTER = 16;
const DRAWER_EXTRA_GUTTER = 24;
const DRAG_THRESHOLD_PX = 5;

const container = document.getElementById("lights-container");
const menu = document.getElementById("menu");
const drawer = document.getElementById("drawer");
const hover = watchAgents(container, () => !menu.hidden || !drawer.hidden || isDragging);
const appHandle = createAppHandle();
container.appendChild(appHandle);

// Initialize drawer content
drawer.appendChild(createDrawer());

tauriEvent?.listen("state-changed", (event) => {
  void uiConfigReady.then(() => {
    lights = Array.isArray(event.payload) ? event.payload : [];
    render();
  });
});

tauriEvent?.listen("config-changed", (event) => {
  const nextMode = event.payload?.displayMode || "parallel";
  if (nextMode !== displayMode) {
    displayMode = nextMode;
    compactFocusProjectId = null;
    hideDrawer();
  }
  void uiConfigReady.then(() => render());
});

function closeOverlays() {
  if (!menu.hidden) hideMenu();
  if (isDrawerOpen()) hideDrawer();
}
window.addEventListener("blur", closeOverlays);
currentWindow?.onFocusChanged?.(({payload}) => {
  if (!payload) closeOverlays();
});
window.addEventListener("retry-ack", ({detail}) => {
  acknowledge(detail);
  render();
});

window.addEventListener("drawer-visibility-changed", () => {
  scheduleWindowResize();
});

document.addEventListener("click", (event) => {
  if (menu.contains(event.target)) {
    return;
  }

  if (drawer.contains(event.target)) {
    hideMenu();
    return;
  }

  hideMenu();

  if (isDrawerOpen() && !event.target.closest(".traffic-light")) {
    hideDrawer();
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    hideMenu();
    hideDrawer();
  }
});

let isDragging = false;
let dragStart = null;
let suppressClick = false;
let pendingDrag = null;

document.addEventListener("pointerdown", async (event) => {
  if (!shouldStartDrag(event)) return;

  // Standby: native drag on pointerdown. Project lights: defer so clicks still work.
  if (event.target.closest(".traffic-light--app")) {
    await beginWindowDrag(event);
    return;
  }

  pendingDrag = {
    pointerId: event.pointerId,
    startX: event.screenX,
    startY: event.screenY,
  };
  try {
    event.currentTarget.setPointerCapture?.(event.pointerId);
  } catch {}
});

document.addEventListener("pointermove", async (event) => {
  if (pendingDrag && event.pointerId === pendingDrag.pointerId) {
    const dx = event.screenX - pendingDrag.startX;
    const dy = event.screenY - pendingDrag.startY;
    if (Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
      pendingDrag = null;
      suppressClick = true;
      await beginWindowDrag(event);
    }
    return;
  }

  if (!isDragging || !dragStart || !currentWindow) return;

  const dx = event.screenX - dragStart.mouseX;
  const dy = event.screenY - dragStart.mouseY;

  try {
    const PhysicalPosition = window.__TAURI__?.dpi?.PhysicalPosition;
    if (PhysicalPosition) {
      await currentWindow.setPosition(
        new PhysicalPosition(dragStart.winX + dx, dragStart.winY + dy),
      );
    }
  } catch {}
});

document.addEventListener("pointerup", async (event) => {
  if (pendingDrag && event.pointerId === pendingDrag.pointerId) {
    pendingDrag = null;
  }

  if (isDragging) {
    try {
      const pos = await currentWindow?.outerPosition();
      if (pos) {
        await safeInvoke("persist_window_position", { x: pos.x, y: pos.y });
      }
    } catch {}
  }

  isDragging = false;
  dragStart = null;
});

async function beginWindowDrag(event) {
  try {
    await currentWindow?.startDragging?.();
    return;
  } catch {}

  isDragging = true;
  const pos = await currentWindow?.outerPosition();
  dragStart = {
    mouseX: event.screenX,
    mouseY: event.screenY,
    winX: pos?.x ?? 0,
    winY: pos?.y ?? 0,
  };
  try {
    event.target.setPointerCapture(event.pointerId);
  } catch {}
}

function statusPriority(status) {
  return ({ Error: 3, Waiting: 4, Working: 2, Done: 1, Idle: 0 }[status] ?? 0);
}

function isRedStatus(status) {
  return status === "Error" || status === "Done" || status === "Idle";
}

function isConfirmableStatus(status) {
  return status === "Error" || status === "Waiting" || status === "Done";
}

function lightsForDisplay() {
  if (displayMode !== "compact" || !lights.length) return lights;
  const priority = light => retrying(light) ? 2.5 : statusPriority(light.status);
  const top = Math.max(...lights.map(priority));
  const focused = lights.find(l => l.project_id === compactFocusProjectId && priority(l) === top)
    || lights.find(l => priority(l) === top);
  compactFocusProjectId = focused.project_id;
  return [focused];
}

function toggleSessionDrawer(projectId, lightState) {
  if (
    isDrawerOpen() &&
    getDrawerMode() === "sessions" &&
    getCurrentDrawerProjectId() === projectId
  ) {
    hideDrawer();
    return;
  }

  showDrawer(
    projectId,
    drawer,
    lightState.sessions || [],
    lightState.project_label || "",
  );
}

function render() {
  syncRetries(lights);
  const displayLights = lightsForDisplay();
  const visibleProjectIds = new Set(displayLights.map((light) => light.project_id));
  appHandle.hidden = lights.length > 0;

  for (const light of displayLights) {
    let element = lightElements.get(light.project_id);
    if (!element) {
      element = createProjectLight(light);
      lightElements.set(light.project_id, element);
      container.appendChild(element);
    }

    updateProjectLight(element, light);
  }

  for (const [projectId, element] of lightElements) {
    if (!visibleProjectIds.has(projectId)) {
      element.remove();
      lightElements.delete(projectId);
    }
  }

  for (const [projectId, element] of lightElements) {
    element.classList.toggle(
      "is-drawer-active",
      isDrawerOpen() &&
        ((getDrawerMode() === "projects" &&
          displayMode === "compact" &&
          projectId === compactFocusProjectId) ||
          (getDrawerMode() === "sessions" &&
            projectId === getCurrentDrawerProjectId())),
    );
  }

  hover.sync();
  if (isDrawerOpen() && getDrawerMode() === "sessions") {
    const drawerProjectId = getCurrentDrawerProjectId();
    const drawerLight = lights.find(
      (light) => light.project_id === drawerProjectId,
    );
    if (
      drawerLight &&
      (drawerLight.sessions?.[0]?.observation || (drawerLight.sessions?.length || 0) > 1 ||
        hasPendingAction(drawerLight.sessions || []))
    ) {
      updateDrawer(
        drawer,
        drawerLight.sessions,
        drawerLight.project_label || "",
      );
    } else {
      hideDrawer();
    }
  }

  if (
    isDrawerOpen() &&
    getDrawerMode() === "projects" &&
    displayMode === "compact"
  ) {
    if (lights.length) updateProjectDrawer(drawer, lights);
    else hideDrawer();
  }

  scheduleWindowResize();
}

function createAppHandle() {
  const root = createLightElement({
    label: "Deva Light",
    status: "Standby",
    title: "Deva Light\n拖动移动窗口 · 右键打开菜单",
    standby: true,
  });
  root.classList.add("traffic-light--app");

  root.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    showMenu(event.clientX, event.clientY, [
      ["刷新状态", () => reconcileLights()],
      ["休息一下", () => safeInvoke("open_news")],
      ["设置", () => safeInvoke("open_settings", { panel: null })],
      ["检查更新", () => safeInvoke("open_settings", { panel: "about" })],
      ["诊断", () => showDiagnostics()],
      ["退出", () => safeInvoke("quit_app")],
    ]);
  });

  return root;
}

function createProjectLight(lightState) {
  const root = createLightElement({
    label: lightState.project_label,
    status: lightState.status,
    title: tooltipFor(lightState),
  });
  root.dataset.projectId = lightState.project_id;
  const origin = lightState.monitor_origin || lightState.monitorOrigin || "local";
  root.classList.add(`origin-${String(origin).toLowerCase()}`);
  const primaryTool = String(lightState.sessions?.[0]?.tool || "claude").toLowerCase();
  root.classList.add(`tool-${primaryTool}`);
  root.dataset.tool = primaryTool;

  // Add session badge
  const badge = document.createElement("div");
  badge.className = "session-badge hidden";
  root.appendChild(badge);

  root.addEventListener("click", (event) => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }

    const projectId = root.dataset.projectId;
    const status = root.dataset.status;
    const sessions = root.lightState?.sessions || [];

    if (retrying(root.lightState) && event.target.closest(".lamp.on")) {
      event.stopPropagation();
      acknowledge(sessions);
      render();
      return;
    }

    if (displayMode === "compact") {
      event.stopPropagation();
      hideMenu();
      if (sessions.length === 1 && isConfirmableStatus(status) &&
          event.target.closest(".lamp.on") && !hasPendingAction(sessions)) {
        safeInvoke("confirm_light", { projectId });
      } else if (isDrawerOpen()) {
        hideDrawer();
      } else {
        showProjectDrawer(drawer, lights);
      }
      return;
    }

    if (displayMode === "parallel" && sessions.length > 1) {
      event.stopPropagation();
      hideMenu();

      if (event.target.closest(".session-badge")) {
        toggleSessionDrawer(projectId, root.lightState);
        scheduleWindowResize();
        return;
      }

      const chip = event.target.closest(".tool-chip");
      if (chip) {
        const session = sessions.find(
          (entry) => entry.session_id === chip.dataset.sessionId,
        );
        if (
          session &&
          isConfirmableStatus(session.status) &&
          !(session.pending_action || session.pendingAction)
        ) {
          safeInvoke("confirm_session", { sessionId: session.session_id });
        }
        return;
      }

      if (
        event.target.closest(".light-housing") ||
        event.target.closest(".light-label")
      ) {
        toggleSessionDrawer(projectId, root.lightState);
        scheduleWindowResize();
        return;
      }

      if (
        isConfirmableStatus(status) &&
        event.target.closest(".lamp.on") &&
        !hasPendingAction(sessions)
      ) {
        safeInvoke("confirm_light", { projectId });
      }
      return;
    }

    if ((status === "Waiting" && hasPendingAction(sessions)) || (sessions[0]?.observation && !event.target.closest(".lamp.on"))) {
      event.stopPropagation();
      hideMenu();
      toggleSessionDrawer(projectId, root.lightState);
      scheduleWindowResize();
      return;
    }

    if (
      isConfirmableStatus(status) &&
      event.target.closest(".lamp.on")
    ) {
      safeInvoke("confirm_light", { projectId });
    }
  });

  root.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (isDrawerOpen()) {
      hideDrawer();
    }
    const projectId = root.dataset.projectId;
    showMenu(event.clientX, event.clientY, [
      ["打开", () => safeInvoke("open_project", { projectId })],
      ["复制路径", () => copyProjectPath(projectId)],
      ["刷新状态", () => reconcileLights()],
      ["休息一下", () => safeInvoke("open_news")],
      ["设置", () => safeInvoke("open_settings")],
      ["移除", () => safeInvoke("remove_light", { projectId })],
    ]);
  });

  updateProjectLight(root, lightState);
  return root;
}

function createLightElement({ label, status, title, standby = false }) {
  const root = document.createElement("section");
  root.className = `traffic-light${standby ? " standby" : ""}`;
  root.title = title;
  root.dataset.status = status;
  root.classList.add(`status-${String(status).toLowerCase()}`);

  const housing = document.createElement("div");
  housing.className = "light-housing";

  const originChip = document.createElement("span");
  originChip.className = "origin-chip hidden";
  housing.appendChild(originChip);

  housing.appendChild(createLamp("red", isRedStatus(status)));
  housing.appendChild(createLamp("yellow", status === "Waiting"));
  housing.appendChild(createLamp("green", status === "Working"));

  const sessionChips = document.createElement("div");
  sessionChips.className = "session-chips";
  housing.appendChild(sessionChips);

  const labelEl = document.createElement("div");
  labelEl.className = "light-label";
  labelEl.textContent = label || "unknown";

  root.append(labelEl, housing);
  return root;
}

function sessionsWithAgents(light) { return light.sessions?.some(s => s.subagents?.length); }

function updateProjectLight(root, lightState) {
  root.lightState = lightState;
  root.dataset.projectId = lightState.project_id;
  root.dataset.status = lightState.status;
  const alert = retrying(lightState);
  root.classList.toggle("retrying", alert);
  root.title = alert ? "正在重试连接 · 点击亮灯确认" : sessionsWithAgents(lightState) ? "" : tooltipFor(lightState);
  root.classList.remove("status-error", "status-waiting", "status-working", "status-done", "status-idle");
  root.classList.add(`status-${String(lightState.status || "Idle").toLowerCase()}`);

  const origin = lightState.monitor_origin || lightState.monitorOrigin || "local";
  root.classList.remove("origin-local", "origin-wsl", "origin-ssh", "origin-remote");
  root.classList.add(`origin-${String(origin).toLowerCase()}`);
  root.classList.toggle(
    "is-actionable",
    alert || isConfirmableStatus(lightState.status),
  );

  const label = root.querySelector(".light-label");
  if (label) {
    const projectName = lightState.project_label || "unknown";
    if (label.dataset.name !== projectName) {
      label.dataset.name = projectName;
      const text = document.createElement("span");
      text.textContent = projectName;
      label.replaceChildren(text);
      measureName(label);
    }
    label.title = sessionsWithAgents(lightState) ? "" : projectName;
  }

  // Update session badge
  const badge = root.querySelector(".session-badge");
  const sessions = lightState.sessions || [];
  if (badge) {
    if (displayMode === "compact" && lights.length > 1) {
      badge.textContent = `${lights.length}`;
      badge.title = "点击打开项目列表";
      badge.classList.remove("hidden");
    } else if (displayMode === "parallel" && shouldShowBadge(sessions)) {
      badge.textContent = getBadgeText(sessions, displayMode);
      badge.title =
        displayMode === "parallel"
          ? `${sessions.length} 个会话 · 点击展开列表`
          : "多会话";
      badge.classList.remove("hidden");
    } else {
      badge.classList.add("hidden");
    }
  }

  // Status to lamp mapping:
  // - Working: Green (AI is actively processing)
  // - Waiting: Yellow (needs user attention)
  // - Error: Flashing red (error / failed retry / auth or network problem)
  // - Done/Idle: Red (session ended or waiting for first prompt)
  root.querySelector(".lamp.red")?.classList.toggle("on", alert || isRedStatus(lightState.status));
  root.querySelector(".lamp.yellow")?.classList.toggle("on", lightState.status === "Waiting");
  root.querySelector(".lamp.green")?.classList.toggle("on", lightState.status === "Working");

  updateOriginChip(root, lightState, origin);
  updateSessionChips(root, sessions);
}

function updateOriginChip(root, lightState, origin) {
  const chip = root.querySelector(".origin-chip");
  if (!chip) return;

  const key = String(origin || "local").toLowerCase();
  const display =
    lightState.origin_display ||
    lightState.originDisplay ||
    lightState.origin_detail ||
    lightState.originDetail ||
    originLabel(origin);
  const detail = lightState.origin_detail || lightState.originDetail || originLabel(origin);
  const originKey = lightState.origin_key || lightState.originKey || key;

  const disconnected = lightState.sessions?.filter(s => s.observation?.disconnected).length || 0;
  root.classList.toggle("disconnected", disconnected > 0 && disconnected === lightState.sessions.length);
  chip.classList.toggle("disconnected", disconnected > 0);
  chip.textContent = disconnected ? "失联" : abbreviateOriginDisplay(display);
  chip.title = `${originLabel(origin)} · ${detail}\n来源键：${originKey}`;
  chip.classList.toggle("hidden", key === "local" || root.classList.contains("traffic-light--app"));
  chip.dataset.origin = key;
  chip.classList.remove("origin-local", "origin-wsl", "origin-ssh", "origin-remote");
  chip.classList.add(`origin-${key}`);
}

function abbreviateOriginDisplay(value) {
  const text = String(value || "").trim();
  if (!text) return "本";
  if (text.length <= 8) return text;
  return `${text.slice(0, 7)}…`;
}

function originLabel(origin) {
  switch (String(origin || "local").toLowerCase()) {
    case "wsl":
      return "WSL";
    case "ssh":
      return "SSH";
    case "remote":
      return "远程";
    default:
      return "本地";
  }
}

function updateSessionChips(root, sessions) {
  const container = root.querySelector(".session-chips");
  if (!container) return;

  const signature = JSON.stringify([displayMode, sessions.map(s => [s.session_id, s.tool, s.status, s.task_name, !!s.pending_action, !!s.subagents?.length, !!flashing(s)])]);
  if (signature === container.chipSignature) return;
  container.chipSignature = signature;
  container.replaceChildren();
  if (root.classList.contains("traffic-light--app") || sessions.length <= 1) {
    container.hidden = true;
    container.classList.remove("is-interactive");
    return;
  }

  const isInteractive = displayMode === "parallel" && sessions.length > 1;
  container.classList.toggle("is-interactive", isInteractive);
  container.hidden = false;

  sessions.forEach((session) => {
    const chip = document.createElement("span");
    const meta = toolMeta(session.tool);
    chip.className = `tool-chip ${meta.chipClass} status-${String(session.status).toLowerCase()}`;
    chip.classList.toggle("retrying", !!flashing(session));
    chip.dataset.sessionId = session.session_id;
    chip.title = flashing(session) ? "正在重连 · 点击确认" : session.subagents?.length ? "" : `${meta.label} · ${session.status} · ${session.task_name || session.session_id}`;
    chip.textContent = meta.shortLabel;

    if (isInteractive) {
      chip.addEventListener("click", (event) => {
        event.stopPropagation();
        if (flashing(session)) {
          acknowledge([session]);
          render();
          return;
        }
        if (
          isConfirmableStatus(session.status) &&
          !(session.pending_action || session.pendingAction)
        ) {
          safeInvoke("confirm_session", { sessionId: session.session_id });
        }
      });
    }

    container.appendChild(chip);
  });
}

function hasPendingAction(sessions) {
  return (sessions || []).some(
    (session) => session.pending_action || session.pendingAction,
  );
}

function createLamp(color, isOn) {
  const lamp = document.createElement("div");
  lamp.className = `lamp ${color}${isOn ? " on" : ""}`;
  return lamp;
}

function toolMeta(tool) {
  switch (String(tool)) {
    case "OpenCode":
      return { label: "OpenCode", chipClass: "opencode", shortLabel: "O", icon: "▣" };
    case "Codex":
      return { label: "Codex", chipClass: "codex", shortLabel: "X", icon: "◇" };
    case "Cursor":
      return { label: "Cursor", chipClass: "cursor", shortLabel: "U", icon: "●" };
    default:
      return { label: "Claude", chipClass: "claude", shortLabel: "C", icon: "◆" };
  }
}

function tooltipFor(lightState) {
  const origin = lightState.monitor_origin || lightState.monitorOrigin;
  const status = lightState.status || "Idle";
  const primaryTool = lightState.sessions?.[0]?.tool;
  const parts = [
    lightState.project_label || lightState.project_id,
    primaryTool ? `工具: ${primaryTool}` : null,
    origin ? `来源: ${origin}` : null,
    status,
    status === "Error"
      ? "错误：点击闪烁红灯确认已处理"
      : null,
    status === "Waiting" || status === "Done"
      ? "点击亮起的黄/红灯确认已处理"
      : null,
  ].filter(Boolean);

  const errorMessage = lightErrorMessage(lightState);
  if (errorMessage) {
    parts.push(errorMessage);
  }

  if (lightState.last_tool_call) {
    parts.push(lightState.last_tool_call);
  }

  return parts.join("\n");
}

function lightErrorMessage(lightState) {
  return (
    lightState.last_error ||
    lightState.lastError ||
    (lightState.sessions || [])
      .find((session) => session.status === "Error" && (session.error_message || session.errorMessage))
      ?.error_message ||
    (lightState.sessions || [])
      .find((session) => session.status === "Error" && (session.error_message || session.errorMessage))
      ?.errorMessage ||
    ""
  );
}

function showMenu(x, y, items) {
  hover.close();
  menu.replaceChildren();

  for (const [label, action, className] of [["关闭", hideMenu, "menu-close"], ...items]) {
    const item = document.createElement("button");
    item.type = "button";
    item.append(icon(label),label);
    if (label === "退出" || label === "移除") item.classList.add("destructive");
    if (className) {
      item.classList.add(className);
    }
    item.addEventListener("click", () => {
      hideMenu();
      action();
    });
    menu.appendChild(item);
  }

  menu.hidden = false;
  const { innerWidth, innerHeight } = window;
  const rect = { width: menu.offsetWidth, height: menu.offsetHeight };
  menu.style.left = `${Math.max(
    MENU_EDGE_GUTTER,
    Math.min(x, innerWidth - rect.width - MENU_EDGE_GUTTER),
  )}px`;
  menu.style.top = `${Math.max(
    MENU_EDGE_GUTTER,
    Math.min(y, innerHeight - rect.height - MENU_EDGE_GUTTER),
  )}px`;
  scheduleWindowResize();
}

function hideMenu() {
  menu.hidden = true;
  scheduleWindowResize();
}

window.addEventListener("resize", scheduleWindowResize);
new ResizeObserver(scheduleWindowResize).observe(drawer);
function scheduleWindowResize() {
  resizeRevision++;
  if (resizeFrame) {
    cancelAnimationFrame(resizeFrame);
  }

  resizeFrame = requestAnimationFrame(resizeWindowToContent);
}

async function resizeWindowToContent() {
  resizeFrame = 0;
  if (!currentWindow) return;

  const bodyStyle = getComputedStyle(document.body);
  const paddingY =
    parseFloat(bodyStyle.paddingTop) + parseFloat(bodyStyle.paddingBottom);

  const contentSize = measureVisibleContent();
  let width = Math.ceil(measureContentRightEdge() + WINDOW_GUTTER_X);
  let height = Math.ceil(contentSize.height + paddingY + WINDOW_GUTTER_Y);

  if (!menu.hidden) {
    // Measure the final layout, independent of the entrance transform.
    const menuRect = { right: menu.offsetLeft + menu.offsetWidth, bottom: menu.offsetTop + menu.offsetHeight };
    width = Math.max(width, Math.ceil(menuRect.right + MENU_EDGE_GUTTER));
    height = Math.max(height, Math.ceil(menuRect.bottom + MENU_EDGE_GUTTER));
  }

  if (!drawer.hidden) {
    const drawerPanel = drawer.querySelector(".session-drawer");
    const box = drawer.getBoundingClientRect();
    const drawerRect = { right: box.left + drawer.offsetWidth, bottom: box.top + (drawerPanel || drawer).offsetHeight };
    width = Math.ceil(
      drawerRect.right + MENU_EDGE_GUTTER + DRAWER_EXTRA_GUTTER,
    );
    height = Math.max(
      height,
      Math.ceil(drawerRect.bottom + MENU_EDGE_GUTTER),
    );
  }

  width = Math.max(72, width);
  height = Math.max(76, height);

  // WebView2 zoom can differ from Windows display scaling.
  const revision = resizeRevision;
  const scale = await currentWindow.scaleFactor?.().catch(() => 0);
  if (revision !== resizeRevision) return;
  const zoom = scale ? window.devicePixelRatio / scale : 1;
  width = Math.ceil(width * zoom);
  height = Math.ceil(height * zoom);
  if (lastWindowSize.width === width && lastWindowSize.height === height) {
    return;
  }

  try {
    await tauriCore?.invoke("resize_main_window", { width, height });
    lastWindowSize = { width, height };
    return;
  } catch (error) {
    console.debug("resizeWindowToContent", error);
  }

  const LogicalSize = window.__TAURI__?.dpi?.LogicalSize;
  if (!LogicalSize) return;

  try {
    await currentWindow.setSize(new LogicalSize(width, height));
    lastWindowSize = { width, height };
  } catch (error) {
    console.debug("resizeWindowToContent fallback", error);
  }
}

function measureContentRightEdge() {
  let right = 0;
  for (const child of document.body.children) {
    if (child.hidden || child.id === "menu") continue;
    const rect = child.getBoundingClientRect();
    if (rect.width > 0) right = Math.max(right, rect.right);
  }
  return right;
}

function measureVisibleContent() {
  const children = [...container.children].filter((child) => !child.hidden);
  if (children.length === 0) {
    return { width: 0, height: 0, count: 0 };
  }

  const containerStyle = getComputedStyle(container);
  const gap = parseFloat(containerStyle.columnGap || containerStyle.gap) || 0;
  const width =
    children.reduce((sum, child) => sum + child.offsetWidth, 0) +
    gap * Math.max(0, children.length - 1);
  const height = Math.max(...children.map((child) => child.offsetHeight));

  return { width, height, count: children.length };
}

function shouldStartDrag(event) {
  if (event.button !== 0 || !menu.hidden) {
    return false;
  }

  if (
    event.target.closest(
      ".menu, button, #drawer, .session-drawer, .session-row, .drawer-close",
    )
  ) {
    return false;
  }

  // Standby handle: drag anywhere on the widget (left click never opens settings).
  if (event.target.closest(".traffic-light--app")) {
    return true;
  }

  // Project lights: drag from the whole widget; badge/chips keep click-only behavior.
  if (event.target.closest(".session-badge")) {
    return false;
  }

  if (
    displayMode === "parallel" &&
    event.target.closest(".tool-chip")
  ) {
    return false;
  }

  return Boolean(event.target.closest(".traffic-light:not(.traffic-light--app)"));
}

async function safeInvoke(command, payload) {
  try {
    return await tauriCore?.invoke(command, payload);
  } catch (error) {
    console.debug(command, error);
    return undefined;
  }
}

async function refreshLights() {
  const nextLights = await safeInvoke("get_lights");
  if (Array.isArray(nextLights)) {
    lights = nextLights;
    render();
  }
}

async function reconcileLights() {
  await safeInvoke("refresh_lights");
  await refreshLights();
}

async function copyProjectPath(projectId) {
  const path = await safeInvoke("copy_path", { projectId });
  if (path && navigator.clipboard) {
    await navigator.clipboard.writeText(path);
  }
}

async function showDiagnostics() {
  await safeInvoke("open_settings", { panel: "advanced" });
}

async function loadUiConfig() {
  const config = await safeInvoke("get_ui_config");
  if (config?.displayMode) {
    displayMode = config.displayMode;
  }
}

uiConfigReady.then(() => {
  refreshLights();
  scheduleWindowResize();
});
window.setInterval(refreshLights, 1000);

currentWindow
  ?.listen?.("tauri://move", async () => {
    try {
      const pos = await currentWindow.outerPosition();
      if (pos) {
        await safeInvoke("persist_window_position", { x: pos.x, y: pos.y });
      }
    } catch {}
  })
  .catch?.(() => {});
