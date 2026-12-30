import { setName } from "./marquee.js";
const {core,event,webviewWindow}=window.__TAURI__;
const panel=document.querySelector("main");
const reduced=matchMedia("(prefers-reduced-motion: reduce)");
const current=webviewWindow.getCurrentWebviewWindow();
let hideTimer, revision=0;
const tell = inside=>event.emit("agents-pointer",inside);
document.documentElement.onpointerenter=()=>tell(true);
document.documentElement.onpointerleave=()=>tell(false);

function update(groups) {
  const saved=panel.scrollTop;
  const before=new Map([...panel.children].map(el=>[el.dataset.key,{el,y:el.offsetTop}]));
  const rows=[];
  for (const group of groups) {
    if (groups.length>1) rows.push({key:"title"+group.key,name:group.label,title:true});
    rows.push(...group.rows);
  }
  let next=panel.firstChild;
  for (const item of rows) {
    const el=before.get(item.key)?.el || document.createElement(item.title?"h2":"div");
    el.dataset.key=item.key;
    if (item.title) el.textContent=item.name;
    else {
      if (!el.firstElementChild) el.append(document.createElement("span"));
      setName(el.firstElementChild,item.name);
    }
    el.title=item.name;
    if (el!==next) panel.insertBefore(el,next);
    next=el.nextSibling;
  }
  while (next) {
    const old=next;
    next=next.nextSibling;
    if (!reduced.matches) {
      const box=old.getBoundingClientRect();
      document.body.append(old);
      Object.assign(old.style,{position:"absolute",left:box.left+"px",top:box.top+"px",width:box.width+"px",pointerEvents:"none"});
      old.animate([{opacity:1},{opacity:0,transform:"translateY(-4px)"}],160).onfinish=()=>old.remove();
    } else old.remove();
  }
  panel.scrollTop=saved;
  if (!reduced.matches && panel.classList.contains("open")) {
    for (const el of panel.children) {
      const previous=before.get(el.dataset.key);
      const dy=previous ? previous.y-el.offsetTop : 4;
      if (dy) el.animate([{transform:"translateY("+dy+"px)",opacity:previous?1:0},{transform:"none",opacity:1}],{duration:160,easing:"ease-out"});
    }
  }
  let count=0, height=34;
  for (const row of rows) {
    height += row.title ? 24 : 28;
    if (!row.title && ++count===6) break;
  }
  return {width:rows.some(r=>r.name.length>16)?224:184,height};
}
await current.listen("agent-list",async ({payload})=>{
  const ticket=++revision;
  clearTimeout(hideTimer);
  if (!payload) {
    panel.classList.remove("open");
    hideTimer=setTimeout(()=>{ current.hide(); panel.replaceChildren(); tell(false); },reduced.matches?0:145);
    return;
  }
  const {groups,...anchor}=payload;
  const size=update(groups);
  const above=await core.invoke("position_agents",{...anchor,...size});
  if (ticket!==revision) return;
  panel.classList.toggle("above",above);
  requestAnimationFrame(()=>{if (ticket===revision) panel.classList.add("open");});
});
