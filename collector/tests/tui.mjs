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
  forms.push({id:"private-form-id"});
  assert.equal(sample(ctx).requestID, "private-form-id");
  assert.ok(!JSON.stringify(sample(ctx)).includes("private-form-id"));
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
test("selecting a nested agent keeps the parent, excludes idle and unrelated threads", () => {
  const root = { time: { busy: 3, idle: 1 }, location: { directory: "/work" } };
  const rows = { root, child: { parentID: "root", agent: "explore" },
    nested: { parentID: "child", agent: "review" }, idle: {parentID:"root"}, fork: {} };
  const api = { get: id => rows[id], family: () => [...Object.keys(rows),"child"],
    root: () => "root", status: id => id === "idle" ? "idle" : "running",
    form: {list: () => []}, permission: {list: () => []} };
  const ctx = {ui:{router:{current:()=>({type:"session",sessionID:"nested"})}},data:{session:api}};
  const result = sample(ctx);
  assert.equal(result.id,"root");
  assert.deepEqual(result.subagents.map(c=>c.name),["explore","review"]);
  root.time.idle = 5;
  assert.equal(sample(ctx).subagents,undefined);
});

test("only the current assistant retry flashes and no error body is exported", () => {
  const last = { type:"assistant", retry:{attempt:3,error:{message:"ECONNREFUSED"}} };
  const session = { time:{busy:2,idle:1} };
  const messages = [last];
  const api = {get:()=>session,message:{list:()=>messages},form:{list:()=>[]},permission:{list:()=>[]}};
  const ctx = {ui:{router:{current:()=>({type:"session",sessionID:"one"})}},data:{session:api}};
  assert.equal(sample(ctx).phase,"Retrying");
  assert.ok(!JSON.stringify(sample(ctx)).includes("ECONNREFUSED"));
  api.permission.list = ()=>[{}];
  assert.equal(sample(ctx).phase,"Permission");
  api.permission.list = ()=>[];
  messages.push({type:"assistant"});
  assert.equal(sample(ctx).phase,"Working");
  session.time.idle=3;
  session.outcome="failed";
  assert.equal(sample(ctx).phase,"Error");
});
