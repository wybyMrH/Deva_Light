// Shared 20 × 20 stroke icons for the native-sized menu and sidebar.
const paths = {
 general:"M3 6h4m4 0h6M3 14h9m4 0h1M7 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0m5 8a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
 wsl:"M3 4h14v12H3zM6 8l2 2-2 2m5 0h3",
 remote:"M8 12l4-4m-5 1L5 11a3 3 0 0 0 4 4l2-2m2-2 2-2a3 3 0 0 0-4-4L9 7",
 monitor:"M3 4h14v10H3zM7 17h6m-3-3v3",
 integration:"M7 3v4m6-4v4M5 7h10v2a5 5 0 0 1-10 0zM10 14v3",
 advanced:"M2 10h4l2-6 4 12 2-6h4",
 about:"M10 9v5m0-8v.5M2.5 10a7.5 7.5 0 1 0 15 0 7.5 7.5 0 1 0-15 0",
 关闭:"M5 5l10 10M15 5 5 15",
 退出:"M10 2v7M6 5a7 7 0 1 0 8 0",
 休息一下:"M3 7h11v5a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4zM14 8h1a2 2 0 0 1 0 4h-1M7 3v1m4-1v1",
 刷新状态:"M16 8a6 6 0 1 0-1 6M16 4v4h-4",
 检查更新:"M10 14V3m-4 4 4-4 4 4M3 13v4h14v-4",
 打开:"M3 5h5l2 2h7v9H3z",
 复制路径:"M7 7h10v10H7zM4 13H3V3h10v1",
 移除:"M4 6h12M8 3h4M6 6l1 11h6l1-11"
};
export function icon(label) {
  const ns="http://www.w3.org/2000/svg";
  const svg=document.createElementNS(ns,"svg");
  const path=document.createElementNS(ns,"path");
  path.setAttribute("d",paths[label] || paths[label==="设置"?"general":"advanced"]);
  for (const [attr,value] of Object.entries({viewBox:"0 0 20 20",width:16,height:16,fill:"none",stroke:"currentColor","aria-hidden":"true","stroke-linecap":"round","stroke-linejoin":"round","stroke-width":1.55})) svg.setAttribute(attr,value);
  svg.append(path);
  return svg;
}
