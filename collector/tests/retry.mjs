import { strict as assert } from "node:assert";
import { test } from "node:test";
import { acknowledge, retrying, syncRetries } from "../../src/retry.js";

test("acknowledge a continuous retry, rearm on recovery and preserve priority", () => {
  const session = {session_id:"one",status:"Working",observation:{retrying:true}};
  const project = {status:"Working", sessions:[session]};
  assert.ok(retrying(project));
  assert.ok(!retrying({...project,status:"Waiting"}));
  assert.ok(!retrying({...project,status:"Error"}));
  acknowledge(project.sessions);
  syncRetries([structuredClone(project)]);
  assert.ok(!retrying(project));
  assert.ok(retrying({...project,sessions:[session,{...session,session_id:"two"}]}));
  session.observation.retrying=false;
  syncRetries([project]);
  session.observation.retrying=true;
  assert.ok(retrying(project));
  session.observation.disconnected=true;
  assert.ok(!retrying(project));
});
