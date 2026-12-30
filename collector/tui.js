import { Plugin } from "@opencode/plugin/tui";
import { createConnection } from "node:net";
import { homedir } from "node:os";

// No prompt, tool arguments, file contents or answers leave the client.
export function sample(ctx) {
  const route = ctx.ui.router.current();
  if (route.type !== "session") return null;
  const api = ctx.data.session;
  const id = api.root?.(route.sessionID) ?? route.sessionID;
  const session = ctx.data.session.get(id);
  if (!session) return null;
  const forms = ctx.data.session.form.list(id, ctx.location) ?? [];
  const permissions = ctx.data.session.permission.list(id) ?? [];
  const busy = (session.time.busy ?? 0) > (session.time.idle ?? 0);
  const last = busy ? api.message?.list?.(id)?.at(-1) : null;
  const retrying = last?.type === "assistant" && last.retry && !last.finish && !last.time?.completed;
  const phase = forms.length ? "Question" : permissions.length ? "Permission" :
    retrying ? "Retrying" : busy ? "Working" : session.outcome === "failed" ? "Error" :
    ["cancelled", "interrupted"].includes(session.outcome) ? "Interrupted" : "Done";
  const result = { id, cwd: session.location?.directory ?? ctx.location?.directory ?? process.cwd(), phase };
  // Compare local request IDs only. Never serialize the form or its ID.
  const request = forms[0] ?? permissions[0];
  if (request?.id) Object.defineProperty(result, "requestID", {value:request.id});
  if (!busy && !forms.length && !permissions.length) return result;
  const children = [];
  for (const childID of new Set(api.family?.(id) ?? [])) {
    if (childID === id || api.status(childID) !== "running") continue;
    const child = api.get(childID);
    if (!child?.parentID || api.root(childID) !== id) continue;
    const created = child.time?.created;
    children.push({
      id: childID, parent_id: child.parentID,
      name: typeof child.agent === "string" ? child.agent.slice(0, 64) : "",
      started_at_ms: Number(created?.epochMilliseconds ?? created) || 0,
    });
  }
  if (children.length) result.subagents = children.sort((a,b) =>
    a.started_at_ms - b.started_at_ms || a.id.localeCompare(b.id));
  return result;
}

export default Plugin.define({
  id: "local.deva-light",
  setup(ctx) {
    let previous, lastSent = 0, at, quiet, pending = false;
    function tick() {
      try {
        if (pending) return;
        const next = sample(ctx);
        const time = Date.now();
        if (next?.id !== previous?.id || next?.requestID !== previous?.requestID || next?.phase !== previous?.phase || next?.cwd !== previous?.cwd) {
          quiet = next?.id !== previous?.id;
          at = time;
          previous = next;
        } else {
          if (JSON.stringify(next?.subagents) === JSON.stringify(previous?.subagents) &&
              time - lastSent < 3000) return;
          previous = next;
        }
        const body = JSON.stringify({ client: process.pid, session: next && { ...next, at, quiet } });
        const socket = createConnection(homedir() + "/.local/share/deva-light/events.sock");
        pending = true;
        socket.on("error", () => socket.destroy());
        socket.on("close", () => { pending = false; });
        socket.setTimeout(1000, () => socket.destroy());
        socket.once("connect", () => { socket.end(body + "\n"); lastSent = time; });
      } catch { pending = false; } // Monitoring must never block OpenCode.
    }
    tick();
    const timer = setInterval(tick, 750);
    return () => clearInterval(timer);
  },
});
