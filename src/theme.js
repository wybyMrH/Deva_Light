(async () => {
  const api = window.__TAURI__;
  let changed = false;
  await api?.event?.listen("config-changed", ({payload}) => {
    changed = true;
    document.documentElement.dataset.theme = payload.theme || "mint";
  });
  const config = await api?.core?.invoke("get_ui_config");
  if (!changed) document.documentElement.dataset.theme = config?.theme || "mint";
})();
