// Keep numbering stable while the user watches a group shrink.
export function groupsFor(light, filter, numbers) {
  const sessions = light.sessions || [];
  const result = [];
  for (const s of sessions) {
    if (filter && s.session_id !== filter) continue;
    if (!s.subagents?.length || s.observation?.disconnected) continue;
    const peers = sessions.filter(t => t.tool === s.tool);
    const label = peers.length > 1 ? s.tool + " " + (peers.indexOf(s) + 1) : s.tool;
    const rows = s.subagents.map(agent => {
      const base = agent.name?.trim() || "Agent";
      const key = JSON.stringify([s.session_id,agent.id]);
      const family = JSON.stringify([s.session_id,base]);
      if (!numbers.has(family)) numbers.set(family,new Map());
      const ids = numbers.get(family);
      if (!ids.has(key)) ids.set(key,ids.size+1);
      return { key, base, ids, number:ids.get(key), unnamed: !agent.name?.trim() };
    });
    result.push({key:s.session_id,label,rows:rows.map(({key,base,ids,number,unnamed}) =>
      ({key,name:unnamed || ids.size>1 ? base+" "+number : base}))});
  }
  return result;
}

export function watchAgents(container, blocked) {
  const events = window.__TAURI__?.event;
  let lamp, filter, enter, exit, active=false, inside=false, serial="";
  const numbers = new Map();
  const send = data => events?.emitTo?.("agents","agent-list",data)?.catch(console.debug);
  function close() {
    clearTimeout(enter);
    clearTimeout(exit);
    if (active) send(null);
    lamp=null; active=false; inside=false; serial=""; numbers.clear();
  }
  function sync() {
    if (!lamp) return;
    if (blocked() || !lamp.isConnected) return close();
    if (!active) return;
    const groups=groupsFor(lamp.lightState,filter,numbers);
    if (!groups.length) return close();
    const rect=lamp.getBoundingClientRect();
    const data={pixelRatio:window.devicePixelRatio,x:rect.left+rect.width/2,top:rect.top,bottom:rect.bottom,groups};
    const key=JSON.stringify(data);
    if (key!==serial) { serial=key; send(data); }
  }
  function leave() {
    clearTimeout(enter);
    clearTimeout(exit);
    exit=setTimeout(()=>{ if (!inside) close(); },220);
  }
  events?.listen?.("agents-pointer",({payload})=>{
    inside=payload;
    if (inside) clearTimeout(exit);
    else if (!lamp?.matches(":hover")) leave();
  });
  container.addEventListener("pointerover", e=>{
    const target=e.target.closest(".traffic-light[data-project-id]");
    if (!target || blocked() || e.buttons) return;
    clearTimeout(exit);
    const id=e.target.closest(".tool-chip")?.dataset.sessionId;
    if (lamp===target && id===filter && active) return;
    clearTimeout(enter);
    lamp=target; filter=id;
    if (active) sync();
    else enter=setTimeout(()=>{ active=true; sync(); },160);
  });
  container.addEventListener("pointerout",e=>{
    if (lamp && !lamp.contains(e.relatedTarget)) leave();
  });
  document.addEventListener("pointerdown",close,true);
  document.addEventListener("keydown",e=>{ if (e.key==="Escape") close(); });
  window.addEventListener("blur",close);
  return {close,sync};
}
