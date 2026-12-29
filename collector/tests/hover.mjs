import { strict as assert } from "node:assert";
import { test } from "node:test";
import { groupsFor } from "../../src/hover.js";
test("project groups, chip filtering and stable numbering",()=>{
 const children=[{id:"a",name:"Explore"},{id:"b",name:"Explore"}];
 const light={sessions:[{tool:"Codex",session_id:"one",subagents:children},{tool:"Codex",session_id:"two",subagents:[{id:"a",name:""}]}]};
 const nums=new Map();
 const groups=groupsFor(light,null,nums);
 assert.deepEqual(groups.map(g=>g.label),["Codex 1","Codex 2"]);
 assert.equal(groups[1].rows[0].name,"Agent 1");
 children.shift();
 assert.deepEqual(groupsFor(light,"one",nums).map(g=>g.rows[0].name),["Explore 2"]);
 light.sessions[0].observation={disconnected:true};
 assert.deepEqual(groupsFor(light,"one",nums),[]);
});
