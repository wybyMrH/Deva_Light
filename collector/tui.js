import { Plugin } from "@opencode/plugin/tui";
import { createConnection } from "node:net";
import { homedir } from "node:os";

// No prompt, tool arguments, file contents or answers leave the client.
export function sample(ctx) {
  const route = ctx.ui.router.current();
  if (route.type !== "session") return null;
  const id = route.sessionID;
  const session = ctx.data.session.get(id);
  if (!session) return null;
  const forms = ctx.data.session.form.list(id, ctx.location) ?? [];
  const permissions = ctx.data.session.permission.list(id) ?? [];
  const busy = (session.time.busy ?? 0) > (session.time.idle ?? 0);
  const phase = forms.length ? "Question" : permissions.length ? "Permission" :
    busy ? "Working" : session.outcome === "failed" ? "Error" :
    ["cancelled", "interrupted"].includes(session.outcome) ? "Interrupted" : "Done";
  return { id, cwd: session.location?.directory ?? ctx.location?.directory ?? process.cwd(), phase };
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
        if (next?.id !== previous?.id || next?.phase !== previous?.phase || next?.cwd !== previous?.cwd) {
          quiet = next?.id !== previous?.id;
          at = time;
          previous = next;
        } else if (time - lastSent < 3000) return;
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
