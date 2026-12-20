const layoutKey = "procyous.workspace-layout.v1";
const presets = new Set(["standard", "wide", "stacked"]);

export function readLayout(storage) {
  try {
    const value = storage.getItem(layoutKey);
    return presets.has(value) ? value : "standard";
  } catch {
    return "standard";
  }
}

export function storeLayout(storage, value) {
  if (!presets.has(value)) return false;
  try {
    storage.setItem(layoutKey, value);
    return true;
  } catch {
    return false;
  }
}

if (typeof document !== "undefined") {
  const selector = document.getElementById("desk-layout");
  const desk = document.getElementById("desk");
  const status = document.getElementById("desk-layout-status");
  let storage;
  try { storage = window.localStorage; } catch {}
  selector.value = desk.dataset.layout = readLayout(storage);
  selector.addEventListener("change", () => {
    if (!presets.has(selector.value)) return;
    desk.dataset.layout = selector.value;
    status.textContent = storeLayout(storage, selector.value)
      ? "Layout saved in this browser." : "Layout changed for this visit only.";
  });
  for (const link of document.querySelectorAll(".workspace-bar nav a")) {
    link.addEventListener("click", event => {
      if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const target = document.getElementById(link.hash.slice(1));
      if (!target) return;
      event.preventDefault();
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "start" });
    });
  }
}
