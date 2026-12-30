// Measure only the text viewport. Dots, badges and scrollbars stay fixed.
function measure(box) {
  const text = box.firstElementChild;
  if (!text || !box.clientWidth) return;
  const distance = Math.ceil(text.scrollWidth - box.clientWidth);
  box.classList.toggle("overflow-name", distance > 0);
  if (distance > 0) {
    box.style.setProperty("--distance", -distance + "px");
    box.style.setProperty("--duration", Math.max(2.8, distance / 32 + 1.3) + "s");
  }
}

const observer = new ResizeObserver(entries => {
  for (const {target} of entries) measure(target);
});

export function setName(box, name) {
  if (!box.classList.contains("name-viewport")) {
    box.classList.add("name-viewport");
    box.replaceChildren(document.createElement("span"));
    observer.observe(box);
  }
  if (box.firstElementChild.textContent === name) return;
  const text = document.createElement("span");
  text.textContent = name;
  box.replaceChildren(text);
  requestAnimationFrame(() => measure(box));
}
