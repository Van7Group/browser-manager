// These functions run inside the page, each one alone: they cannot use anything from outside of themselves.
// Nothing is added to a page until an agent asks for it.

export function text() {
  const all = document.body?.innerText ?? "";
  return { url: location.href, title: document.title, text: all.slice(0, 20_000), ...(all.length > 20_000 && { truncated: true }) };
}

export function snapshot() {
  // Remembered before anything is pressed: "show the password" turns such a field into an ordinary one.
  const hidden = (globalThis.__agentHidden ??= new WeakSet());
  for (const f of document.querySelectorAll("input")) if (f.type === "password" || /password|one-time-code|cc-/i.test(f.getAttribute("autocomplete") ?? "")) hidden.add(f);
  const clean = (s, n) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  const seen = (el) => {
    const r = el.getBoundingClientRect(), css = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && css.visibility !== "hidden" && css.display !== "none";
  };
  const all = document.querySelectorAll('a[href], button, input, select, textarea, summary, [role="button"], [role="link"], [role="textbox"], [tabindex], [contenteditable="true"], [onclick]');
  const shown = [...all].filter(seen);
  const refs = (globalThis.__agentRefs = shown.slice(0, 250)); // lives in the world of the extension, the page does not see it
  const elements = refs.map((el, ref) => {
    const type = el.getAttribute("type");
    const item = { ref, tag: el.tagName.toLowerCase(), type, role: el.getAttribute("role"), text: clean(el.getAttribute("aria-label") || el.placeholder || el.innerText, 80) };
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      item.name = el.name || null;
      item.value = hidden.has(el) ? (el.value ? "[hidden]" : "") : clean(el.value, 80);
    }
    if (el instanceof HTMLAnchorElement) item.href = el.href.slice(0, 200);
    return Object.fromEntries(Object.entries(item).filter(([, v]) => v !== null && v !== ""));
  });
  return { url: location.href, title: document.title, elements, ...(shown.length > refs.length && { truncated: true }) };
}

export function click(ref) {
  // Remembered before anything is pressed: "show the password" turns such a field into an ordinary one.
  const hidden = (globalThis.__agentHidden ??= new WeakSet());
  for (const f of document.querySelectorAll("input")) if (f.type === "password" || /password|one-time-code|cc-/i.test(f.getAttribute("autocomplete") ?? "")) hidden.add(f);
  const el = globalThis.__agentRefs?.[ref];
  if (!el?.isConnected) return { error: "this element is gone, take a new snapshot" };
  el.scrollIntoView({ block: "center" });
  el.click();
  return { clicked: ref };
}

export function fill(ref, value) {
  const el = globalThis.__agentRefs?.[ref];
  if (!el?.isConnected) return { error: "this element is gone, take a new snapshot" };
  el.focus();
  if (el instanceof HTMLSelectElement) {
    const option = [...el.options].find((o) => o.value === value || o.text.trim() === value);
    if (!option) return { error: "there is no such choice" };
    el.value = option.value;
  } else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value); // past the wrapper that React puts on the field
  } else if (el.isContentEditable) {
    getSelection().selectAllChildren(el);
    document.execCommand("insertText", false, value);
  } else return { error: "this is not a field" };
  el.dispatchEvent(new InputEvent("input", { bubbles: true, data: value }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return { filled: ref };
}

export function scroll(dy) {
  scrollBy(0, dy);
  return { y: Math.round(scrollY) };
}

export function press(key) {
  const el = document.activeElement ?? document.body;
  const go = el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  el.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true }));
  if (go && key === "Enter" && el instanceof HTMLInputElement) el.form?.requestSubmit(); // made-up keys do not do this by themselves
  return { pressed: key };
}
