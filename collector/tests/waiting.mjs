import {test} from "node:test";
import assert from "node:assert/strict";
import {priority, pulsing, silence, syncWaiting} from "../../src/waiting.js";

const question = (id, at) => ({
  project_id:id, status:"Waiting", sessions:[{
    session_id:id, status:"Waiting",
    pending_action:{action_id:id+at,created_at_ms:at},
  }]
});

test("FIFO survives refresh and acknowledgement, another question rearms", () => {
  const older = question("a",5), later = question("b",9);
  const error = {status:"Error"}, work = {status:"Working"};
  const lights = [work,later,older,error];
  syncWaiting(lights);
  assert.deepEqual(priority(lights),[older,later,work,error]);
  assert.deepEqual(priority(lights,true),[older,later,error,work]);
  assert.equal(lights[0],work);
  silence(older);
  older.sessions[0].subagents = [{id:"child"}];
  syncWaiting(structuredClone(lights));
  assert.equal(pulsing(older),false);
  assert.equal(pulsing(later),true);
  assert.equal(priority(lights)[0],older);
  lights[2] = question("a",11);
  syncWaiting(lights);
  assert.equal(pulsing(lights[2]),true);
  assert.equal(priority(lights)[0],later);
});

test("one session can be silenced without muting another in the same project", () => {
  const light = question("one",1);
  light.sessions.push(question("two",2).sessions[0]);
  syncWaiting([light]);
  silence(light.sessions[0]);
  assert.equal(pulsing(light),true);
  silence(light);
  assert.equal(pulsing(light),false);
  syncWaiting([]);
  syncWaiting([light]);
  assert.equal(pulsing(light),true);
});
