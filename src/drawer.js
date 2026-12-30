import { pulsing } from "./waiting.js";
import { groupsFor } from "./hover.js";
import { flashing, retrying } from "./retry.js";

let expanded = null;
const numbers = new Map();

export function measureName(box) {
  requestAnimationFrame(() => {
    if (!box.isConnected || !box.clientWidth) return;
    const text = box.firstElementChild;
    const distance = text.scrollWidth - box.clientWidth;
    box.classList.toggle("overflow-name", distance > 1);
    box.style.setProperty("--distance", -distance + "px");
    box.style.setProperty("--duration", Math.max(4, distance / 26 + 2) + "s");
  });
}

let currentDrawerProjectId = null;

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
  closeBtn.setAttribute("aria-label", "关闭");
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
  const panel = drawerRoot.querySelector(".session-drawer");
  const content = drawerRoot.querySelector(".drawer-content");
  const title = drawerRoot.querySelector(".drawer-title");
  if (!content || !panel) return;

  if (title) {
    title.textContent = projectLabel ? `${projectLabel} · 会话` : "会话列表";
  }

  const signature = JSON.stringify(sessions.map(s => [s, !!flashing(s)]));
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

// Preserve the project identity when several conversations share one light.
export function projectName(light) {
  const session = light.sessions?.length === 1 ? light.sessions[0] : null;
  const localCodex = session?.tool === "Codex" && !session.observation;
  return (localCodex && session.task_name?.trim()) || light.project_label || light.project_id || "Deva Light";
}

export function projectTooltip(light) {
  const names = light.sessions?.filter(s => s.tool === "Codex" && !s.observation)
    .map(s => s.task_name).filter(Boolean) || [];
  return [light.project_label || light.project_id, ...names].join("\n");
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
  name.title = name.textContent;
  info.append(name,detail);

  if (session.status === "Waiting") {
    row.classList.add("is-actionable");
    row.onclick = () => silenceRequest(session);
  } else if (flashing(session)) {
    detail.textContent = "正在重连 · 点击确认";
    indicator.classList.add("retrying");
    row.classList.add("is-actionable");
    row.onclick = () => acknowledge([session]);
  } else if (isConfirmableStatus(session.status) && !pendingAction) {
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

function acknowledge(sessions) {
  window.dispatchEvent(new CustomEvent("retry-ack", {detail:sessions}));
}

function silenceRequest(light) {
  window.dispatchEvent(new CustomEvent("waiting-ack", {detail:light}));
}

export function updateIndicator(indicator, project) {
  const alert = retrying(project);
  const state = {Working:"工作中",Waiting:"点击停止闪烁，仍需在原工具处理",Error:"任务失败",Done:"已完成",Idle:"空闲"};
  indicator.className = "project-indicator status-" + project.status.toLowerCase() + (alert ? " retrying" : "");
  indicator.title = alert ? "正在重连 · 点击确认" : state[project.status];
  indicator.setAttribute("aria-label",indicator.title);
  const confirmable = isConfirmableStatus(project.status);
  indicator.setAttribute("aria-disabled", String(!alert && !confirmable));
  indicator.onclick = () => {
    if (project.status === "Waiting") silenceRequest(project);
    else if (alert) acknowledge(project.sessions);
    else if (confirmable) window.__TAURI__?.core.invoke("confirm_light", {projectId:project.project_id});
  };
}

export function collapseAgents() {
  expanded = null;
  numbers.clear();
}

export function updateProjects(panel, projects) {
  const content = panel.querySelector(".drawer-content");
  panel.querySelector(".standby").hidden = projects.length > 0;
  content.hidden = !projects.length;
  const first = content.firstElementChild?.dataset.projectId;
  const previous = new Map([...content.children].map(el => [el.dataset.projectId, el]));
  const scroll = content.scrollTop;
  if (!projects.some(p => p.project_id === expanded)) expanded = null;
  projects.forEach((project, i) => {
    const id = project.project_id;
    const item = previous.get(id) || createProjectRow(id);
    previous.delete(id);
    if (content.children[i] !== item) content.insertBefore(item, content.children[i] || null);
    const [row, children] = item.children;
    const [indicator, name] = row.children;
    const label = projectName(project);
    if (name.textContent !== label) name.firstElementChild.textContent = label;
    name.title = projectTooltip(project);
    measureName(name);
    row.classList.toggle("attention", pulsing(project));
    updateIndicator(indicator, project);
    const hasAgents = project.sessions?.some(s => s.subagents?.length && !s.observation?.disconnected);
    if (!hasAgents && expanded === id) expanded = null;
    name.setAttribute("aria-disabled", String(!hasAgents));
    name.setAttribute("aria-expanded",String(expanded === id));
    name.onclick = () => {
      if (!hasAgents) return;
      numbers.clear();
      expanded = expanded === id ? null : id;
      updateProjects(panel, projects);
      if (expanded === id) {
        const inset = parseFloat(getComputedStyle(content).paddingTop);
        const top = item.offsetTop;
        const bottom = top + Math.min(item.offsetHeight, content.clientHeight - 2 * inset);
        if (bottom > content.scrollTop + content.clientHeight - inset) content.scrollTop = bottom - content.clientHeight + inset;
        if (top < content.scrollTop) content.scrollTop = top - inset;
      }
    };
    const groups = expanded === id ? groupsFor(project, null, numbers) : [];
    const key = JSON.stringify(groups);
    if (children.signature !== key) {
      children.signature = key;
      children.hidden = !groups.length;
      children.replaceChildren();
      for (const group of groups) {
        if (groups.length > 1) {
          const heading = document.createElement("strong");
          heading.textContent = group.label;
          children.append(heading);
        }
        for (const agent of group.rows) {
          const line = document.createElement("div");
          line.textContent = agent.name;
          line.title = agent.name;
          children.append(line);
        }
      }
    }
  });
  previous.forEach(item => item.remove());
  content.scrollTop = first !== projects[0]?.project_id && pulsing(projects[0] || {}) ? 0 : scroll;
}

function isConfirmableStatus(status) {
  return status === "Error" || status === "Waiting" || status === "Done";
}

function createProjectRow(id) {
  const item = document.createElement("section");
  item.dataset.projectId = id;
  const row = document.createElement("div");
  row.className = "project-row";
  const indicator = document.createElement("button");
  const name = document.createElement("button");
  name.className = "project-name";
  name.append(document.createElement("span"));
  row.append(indicator, name);
  const children = document.createElement("div");
  children.className = "project-agents";
  item.append(row, children);
  return item;
}

export function showDrawer(
  projectId,
  drawerRoot,
  sessions,
  projectLabel = "",
) {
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
  notifyVisibilityChange();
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
