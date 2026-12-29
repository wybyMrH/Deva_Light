import { readFile } from "node:fs/promises";
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { registerHooks } from "node:module";

// Replace only the host's plugin registration, keeping real TUI adapter code.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@opencode/plugin/tui") {
      return { shortCircuit: true, url: "data:text/javascript,export const Plugin={define:p=>p}" };
    }
    return next(specifier, context);
  },
});
const source = await readFile(new URL("../tui.js", import.meta.url), "utf8");
const { sample } = await import("data:text/javascript," + encodeURIComponent(source));
test("OpenCode 2.x priority and task states", () => {
  const session = { time: { busy: 3, idle: 2 }, location: { directory: "/work" } };
  const forms = [], permissions = [];
  const ctx = {
    ui: { router: { current: () => ({ type: "session", sessionID: "one" }) } },
    data: { session: { get: () => session, form: { list: () => forms }, permission: { list: () => permissions } } },
  };
  assert.deepEqual(sample(ctx), { id: "one", cwd: "/work", phase: "Working" });
  permissions.push({});
  assert.equal(sample(ctx).phase, "Permission");
  forms.push({});
  assert.equal(sample(ctx).phase, "Question");
  permissions.pop();
  forms.pop();
  session.time.idle = 4;
  assert.equal(sample(ctx).phase, "Done");
  session.outcome = "failed";
  assert.equal(sample(ctx).phase, "Error");
  session.outcome = "interrupted";
  assert.equal(sample(ctx).phase, "Interrupted");
  ctx.ui.router.current = () => ({ type: "home" });
  assert.equal(sample(ctx), null);
});
