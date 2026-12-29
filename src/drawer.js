/**
 * Session Drawer Component
 *
 * Shows individual session status when a project has multiple sessions.
 * Drawer expands to the right of the light group.
 *
 * Sorting: Waiting (yellow) > Error (flashing red) > Working (green) > Done/Idle (red)
 */

let currentDrawerProjectId = null;
let drawerMode = "sessions";

/**
 * Create drawer element for a project
 */
export function createDrawer() {
  const drawer = document.createElement("div");
  drawer.className = "session-drawer";

  const header = document.createElement("div");
  header.className = "drawer-header";

  const title = document.createElement("span");
  title.className = "drawer-title";
  title.textContent = "会话列表";

  const closeBtn = document.createElement("button");
  closeBtn.className = "drawer-close";
  closeBtn.type = "button";
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", () => hideDrawer());

  header.append(title, closeBtn);
  drawer.appendChild(header);

  const content = document.createElement("div");
  content.className = "drawer-content";
  drawer.appendChild(content);

  return drawer;
}

/**
 * Update drawer content with sessions
 */
export function updateDrawer(drawerRoot, sessions, projectLabel = "") {
  drawerMode = "sessions";
  const panel = drawerRoot.querySelector(".session-drawer");
  const content = drawerRoot.querySelector(".drawer-content");
  const title = drawerRoot.querySelector(".drawer-title");
  if (!content || !panel) return;

  if (title) {
    title.textContent = projectLabel ? `${projectLabel} · 会话` : "会话列表";
  }

  const signature = JSON.stringify(sessions);
  if (content.signature === signature) return;
  content.signature = signature;
  content.replaceChildren();

  const sorted = [...sessions].sort((a, b) => {
    const priority = { Error: 1, Waiting: 0, Working: 2, Done: 3, Idle: 4 };
    return (priority[a.status] ?? 99) - (priority[b.status] ?? 99);
  });

  for (const session of sorted) {
    content.appendChild(createSessionRow(session));
  }
}

/**
 * Update drawer content without changing visibility.
 */
export function syncSessionDrawer(drawerRoot, sessions, projectLabel = "") {
  updateDrawer(drawerRoot, sessions, projectLabel);
}

/**
 * Create a session row element
 */
function createSessionRow(session) {
  const row = document.createElement("div");
  row.className = "session-row";
  row.dataset.sessionId = session.session_id;
  row.dataset.status = session.status;

  const indicator = document.createElement("div");
  indicator.className = `session-status status-${session.status.toLowerCase()}`;


  const info = document.createElement("div");
  info.className = "session-info";

  const name = document.createElement("span");
  name.className = "session-name";
  const obs = session.observation;
  const pendingAction = session.pending_action || session.pendingAction;
  const error = session.error_message || session.errorMessage;
  const labels = { Working:"正在工作", Waiting:"等待操作", Done:"已完成", Idle:"空闲", Error:"任务失败" };
  const detail = document.createElement("span");
  detail.className = "session-tool";
  const title = formatToolLabel(session.tool);
  name.textContent = title;
  if (session.task_name) name.textContent += " · " + session.task_name;
  detail.textContent = obs?.disconnected ? "连接中断" : obs?.interrupted ? "已停止" :
    pendingAction?.title || error || labels[session.status] || "";
  row.title = [title,formatOrigin(session.monitor_origin),shortenSessionId(session.session_id),
    obs?.source,obs && new Date(obs.at).toLocaleTimeString(),error,
    pendingAction?.decisions?.map(formatDecisionLabel).join(" / ")].filter(Boolean).join(" · ");
  if (obs?.disconnected) indicator.className = "session-status status-idle";
  info.append(name,detail);

  if (isConfirmableStatus(session.status) && !pendingAction) {
    row.classList.add("is-actionable");
    row.addEventListener("click", (event) => {
      event.stopPropagation();
      if (window.__TAURI__?.core) {
        window.__TAURI__.core.invoke("confirm_session", {
          sessionId: row.dataset.sessionId,
        });
      }
    });
  }

  row.append(indicator, info);
  return row;
}

function formatDecisionLabel(decision) {
  switch (decision) {
    case "OpenProvider":
      return "回到原工具处理";
    case "Dismiss":
      return "可确认清除";
    case "Approve":
      return "可批准";
    case "Deny":
      return "可拒绝";
    case "AskInProvider":
      return "在工具内询问";
    case "Defer":
      return "稍后处理";
    default:
      return "";
  }
}

function formatToolLabel(tool) {
  switch (String(tool)) {
    case "OpenCode":
      return "OpenCode";
    case "Codex":
      return "Codex";
    case "Cursor":
      return "Cursor";
    default:
      return "Claude";
  }
}

function formatOrigin(origin) {
  switch (String(origin).toLowerCase()) {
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

function shortenSessionId(sessionId) {
  if (!sessionId || sessionId.length <= 16) {
    return sessionId || "unknown";
  }

  return `${sessionId.slice(0, 8)}…${sessionId.slice(-4)}`;
}

/**
 * Show drawer for a specific project
 */
export function updateProjectDrawer(drawerRoot, projects) {
  drawerMode = "projects";
  const panel = drawerRoot.querySelector(".session-drawer");
  const content = drawerRoot.querySelector(".drawer-content");
  const title = drawerRoot.querySelector(".drawer-title");
  if (!content || !panel) return;

  if (title) {
    title.textContent = `项目列表 (${projects.length})`;
  }

  content.signature = null;
  content.replaceChildren();

  const sorted = [...projects].sort((a, b) => {
    const priority = { Error: 1, Waiting: 0, Working: 2, Done: 3, Idle: 4 };
    return (priority[a.status] ?? 99) - (priority[b.status] ?? 99);
  });

  for (const project of sorted) {
    content.appendChild(createProjectRow(project));
  }
}

function isConfirmableStatus(status) {
  return status === "Error" || status === "Waiting" || status === "Done";
}

function createProjectRow(project) {
  const row = document.createElement("div");
  row.className = "session-row project-row";
  row.dataset.projectId = project.project_id;
  row.dataset.status = project.status;

  const indicator = document.createElement("div");
  indicator.className = `session-status status-${project.status.toLowerCase()}`;
  indicator.title = project.status;

  const info = document.createElement("div");
  info.className = "session-info";

  const name = document.createElement("span");
  name.className = "session-name";
  name.textContent = project.project_label || project.project_id;

  const tool = document.createElement("span");
  tool.className = "session-tool";
  const origin = project.monitor_origin || project.monitorOrigin;
  tool.textContent = origin
    ? `${formatOrigin(origin)} · ${project.sessions?.length || 0} 个会话`
    : `${project.sessions?.length || 0} 个会话`;

  info.append(name, tool);
  row.append(indicator, info);
  row.addEventListener("click", (event) => {
    event.stopPropagation();
    window.dispatchEvent(
      new CustomEvent("drawer-project-selected", {
        detail: { projectId: project.project_id },
      }),
    );
  });

  return row;
}

export function showProjectDrawer(drawerRoot, projects) {
  drawerMode = "projects";
  currentDrawerProjectId = "__projects__";
  drawerRoot.hidden = false;

  const panel = drawerRoot.querySelector(".session-drawer");
  if (panel) {
    panel.hidden = false;
  }

  updateProjectDrawer(drawerRoot, projects);
  notifyVisibilityChange();
}

export function showDrawer(
  projectId,
  drawerRoot,
  sessions,
  projectLabel = "",
) {
  drawerMode = "sessions";
  currentDrawerProjectId = projectId;
  drawerRoot.hidden = false;

  const panel = drawerRoot.querySelector(".session-drawer");
  if (panel) {
    panel.hidden = false;
  }

  updateDrawer(drawerRoot, sessions, projectLabel);
  notifyVisibilityChange();
}

/**
 * Hide drawer
 */
export function hideDrawer() {
  const drawerRoot = document.getElementById("drawer");
  if (!drawerRoot) return;

  drawerRoot.hidden = true;
  const panel = drawerRoot.querySelector(".session-drawer");
  if (panel) {
    panel.hidden = true;
  }

  currentDrawerProjectId = null;
  drawerMode = "sessions";
  notifyVisibilityChange();
}

export function getDrawerMode() {
  return drawerMode;
}

export function isDrawerOpen() {
  const drawerRoot = document.getElementById("drawer");
  return Boolean(drawerRoot && !drawerRoot.hidden);
}

export function getCurrentDrawerProjectId() {
  return currentDrawerProjectId;
}

function notifyVisibilityChange() {
  window.dispatchEvent(new CustomEvent("drawer-visibility-changed"));
}

/**
 * Get badge text for session count
 */
export function getBadgeText(sessions, mode = "parallel") {
  if (sessions.length <= 1) return "";
  if (mode === "parallel") {
    return String(sessions.length);
  }
  const completed = sessions.filter((s) => s.status === "Done").length;
  return `${completed}/${sessions.length}`;
}

/**
 * Check if should show badge
 */
export function shouldShowBadge(sessions) {
  return sessions.length > 1;
}
