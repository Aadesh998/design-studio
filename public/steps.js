// Live, step-by-step progress for one request: what is happening now, what is done, how long each step
// took, and an approximate overall progress bar. A finished run can be saved and shown again later.

const fmt = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
};

const h = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

export class StepTracker {
  constructor(container, { onChange } = {}) {
    this.onChange = onChange ?? (() => {});
    this.steps = [];
    this.active = null;
    this.t0 = Date.now();
    this.pct = 0;

    this.root = h("div", "steps-live");
    const bar = h("div", "progress");
    bar.setAttribute("role", "progressbar");
    bar.setAttribute("aria-label", "Progress");
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", "100");
    this.fill = h("div", "progress-fill");
    bar.append(this.fill);
    this.bar = bar;
    this.meta = h("div", "progress-meta");
    this.meta.setAttribute("aria-live", "polite");
    this.list = h("ol", "steps");
    this.root.append(bar, this.meta, this.list);
    container.append(this.root);

    this.timer = setInterval(() => this.#tick(), 1000);
  }

  get activeId() {
    return this.active?.id ?? null;
  }

  /** Start a new step; the current one is marked done. */
  start(id, label, { detail = "", progress } = {}) {
    if (this.active?.id === id) {
      if (detail) this.detail(detail);
      if (progress != null) this.progress(progress);
      return;
    }
    this.#complete();
    const li = h("li", "step active");
    const dot = h("span", "step-dot");
    dot.setAttribute("aria-hidden", "true");
    const lab = h("span", "step-label", label);
    const time = h("span", "step-time", "");
    const det = h("div", "step-detail", detail);
    const items = h("ul", "step-items");
    li.append(dot, lab, time, det, items);
    this.list.append(li);
    this.active = { id, label, detail, items: [], start: Date.now(), li, time, det, ul: items, state: "active" };
    this.steps.push(this.active);
    if (progress != null) this.progress(progress);
    this.#render();
  }

  /** Rename the current step (e.g. a reply that turned out to be a plan). */
  relabel(id, label) {
    if (!this.active) return;
    this.active.id = id;
    this.active.label = label;
    this.active.li.querySelector(".step-label").textContent = label;
    this.#render();
  }

  detail(text) {
    if (!this.active) return;
    this.active.detail = text;
    this.active.det.textContent = text;
    this.onChange(this.#statusText());
  }

  /** A sub-item under the current step (e.g. a file that was read). */
  item(text) {
    if (!this.active || this.active.items.includes(text)) return;
    this.active.items.push(text);
    this.active.ul.append(h("li", "", text));
  }

  /** Overall progress 0–100; never goes backwards. */
  progress(p) {
    this.pct = Math.max(this.pct, Math.min(100, Math.round(p)));
    this.fill.style.width = `${this.pct}%`;
    this.bar.setAttribute("aria-valuenow", String(this.pct));
  }

  finish(detail) {
    if (detail && this.active) this.detail(detail);
    this.#complete();
    this.progress(100);
    this.#stop();
    this.root.classList.add("finished");
    this.meta.textContent = `Done · ${this.steps.length} step${this.steps.length === 1 ? "" : "s"} · ${fmt(Date.now() - this.t0)}`;
  }

  fail(message) {
    if (this.active) {
      this.active.state = "failed";
      this.active.li.classList.replace("active", "failed");
      this.active.ms = Date.now() - this.active.start;
      this.active.time.textContent = fmt(this.active.ms);
      if (message) this.detail(message);
      this.active = null;
    }
    this.#stop();
    this.root.classList.add("finished", "has-failed");
    this.meta.textContent = `Stopped · ${fmt(Date.now() - this.t0)}`;
  }

  /** Plain data to save with the message. */
  summary() {
    return {
      ms: Date.now() - this.t0,
      steps: this.steps.map((s) => ({ label: s.label, detail: s.detail, items: s.items, ms: s.ms ?? Date.now() - s.start, state: s.state })),
    };
  }

  #complete() {
    if (!this.active) return;
    this.active.state = "done";
    this.active.ms = Date.now() - this.active.start;
    this.active.li.classList.replace("active", "done");
    this.active.time.textContent = fmt(this.active.ms);
    this.active = null;
  }

  #stop() {
    clearInterval(this.timer);
  }

  #statusText() {
    if (!this.active) return "";
    return `${this.active.label}${this.active.detail ? ` · ${this.active.detail}` : ""}`;
  }

  #tick() {
    if (this.active) this.active.time.textContent = fmt(Date.now() - this.active.start);
    this.#render(false);
  }

  #render(announce = true) {
    const n = this.steps.length;
    this.meta.textContent = `Step ${n}${this.active ? ` · ${this.active.label}` : ""} · ${fmt(Date.now() - this.t0)}`;
    if (announce) this.onChange(this.#statusText());
  }
}

/** Collapsed "how this was made" list for a saved message. */
export function renderStepSummary(summary) {
  if (!summary?.steps?.length) return null;
  const d = h("details", "steps-summary");
  const failed = summary.steps.some((s) => s.state === "failed");
  d.append(h("summary", "", `${failed ? "Stopped after" : "Done in"} ${summary.steps.length} step${summary.steps.length === 1 ? "" : "s"} · ${fmt(summary.ms)}`));
  const ol = h("ol", "steps");
  for (const s of summary.steps) {
    const li = h("li", `step ${s.state === "failed" ? "failed" : "done"}`);
    const dot = h("span", "step-dot");
    dot.setAttribute("aria-hidden", "true");
    li.append(dot, h("span", "step-label", s.label), h("span", "step-time", fmt(s.ms)));
    if (s.detail) li.append(h("div", "step-detail", s.detail));
    if (s.items?.length) {
      const ul = h("ul", "step-items");
      for (const it of s.items) ul.append(h("li", "", it));
      li.append(ul);
    }
    ol.append(li);
  }
  d.append(ol);
  return d;
}
