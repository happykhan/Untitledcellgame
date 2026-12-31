import { showPause } from "./run-overlays.mjs";

function setText(el, value) {
  const text = String(value);
  if (el.textContent !== text) el.textContent = text;
}

// Native controls stay sharp and retain their touch size at every camera zoom.
export default class CellHUD {
  constructor({ onDivide, onBurst, onConjugate, onTumble, onTogglePause }) {
    const icons = {
      divide:
        '<path d="M9 5a5 5 0 0 0-5 5v4a5 5 0 0 0 5 5m6-14a5 5 0 0 1 5 5v4a5 5 0 0 1-5 5M12 3v3m0 3v3m0 3v3m0 3v0"/>',
      burst:
        '<circle cx="12" cy="12" r="4"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/>',
      gene: '<path d="M6 3c0 8 12 10 12 18M18 3c0 8-12 10-12 18M7 6h10M9 10h6M9 14h6M7 18h10"/>',
      tumble: '<path d="M5 9a8 8 0 1 1 0 7M5 3v6h6"/>',
      pause: '<path d="M9 5v14M15 5v14"/>',
    };
    const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[name]}</svg>`;
    const action = (name, label, key, detail) =>
      `<button class="action action--${name}" data-action="${name}" aria-label="${label} (${key})" aria-describedby="detail-${name}">${icon(name)}<span><strong>${label}</strong><small id="detail-${name}">${detail}</small></span><kbd>${key}</kbd></button>`;
    this.root = document.createElement("div");
    this.root.className = "cell-hud";
    this.root.innerHTML = `
      <div class="swim-bearing" hidden aria-hidden="true"></div>
      <div class="hud-top">
        <div class="energy-panel">
          <div class="energy-label"><span>Energy</span><strong data-energy></strong></div>
          <div class="energy-track" role="progressbar" aria-label="Energy" aria-valuemin="0" aria-valuemax="200"><div data-energy-fill></div><i title="Division threshold: over 150 energy"></i></div>
          <span class="energy-caption" data-energy-caption>Feed to divide</span>
        </div>
        <div class="run-info"><span><strong data-score>0</strong> pts</span><span data-temperature>37°C</span><button class="pause-button" data-action="pause" aria-label="Pause game">${icon("pause")}</button></div>
      </div>
      <div class="lineage-row"><span data-lineage></span><button type="button" data-action="traits" aria-haspopup="dialog"></button></div>
      <div class="feedback"><div class="hud-offer" id="offer"></div>
      <div class="hud-message" role="status" aria-live="polite"></div></div>
      <div class="movement-panel"><span class="movement-hint">WASD / arrows · Hold left click to steer</span></div>
      <div class="actions">
        ${action("tumble", "Tumble", "Space", "Change direction")}
        ${action("gene", "Conjugate", "C", "Find a nearby cell")}
        ${action("burst", "Burst", "B", "30 energy")}
        ${action("divide", "Divide", "F", "Over 150 energy")}
      </div>`;
    document.body.appendChild(this.root);
    this.bearing = this.root.querySelector(".swim-bearing");
    this.energy = this.root.querySelector("[data-energy]");
    this.fill = this.root.querySelector("[data-energy-fill]");
    this.track = this.root.querySelector(".energy-track");
    this.caption = this.root.querySelector("[data-energy-caption]");
    this.score = this.root.querySelector("[data-score]");
    this.temperature = this.root.querySelector("[data-temperature]");
    this.lineage = this.root.querySelector("[data-lineage]");
    this.onTogglePause = onTogglePause;
    this.buttons = Object.fromEntries(
      [...this.root.querySelectorAll("[data-action]")].map((button) => [button.dataset.action, button]),
    );
    this.offer = this.root.querySelector(".hud-offer");
    this.buttons.gene.setAttribute("aria-describedby", "detail-gene offer");
    this.message = this.root.querySelector(".hud-message");
    const actions = {
      divide: onDivide,
      burst: onBurst,
      gene: onConjugate,
      tumble: onTumble,
      pause: onTogglePause,
      traits: onTogglePause,
    };
    const activate = (event) => {
      const button = event.target.closest("[data-action]");
      if (!button || button.disabled) return;
      actions[button.dataset.action]();
      if (event.detail && !["pause", "traits"].includes(button.dataset.action)) button.blur();
    };
    this.root.addEventListener("click", activate);
    // Browsers may omit click for the second thumb while the first steers.
    this.root.addEventListener("pointerdown", (event) => {
      if (event.pointerType !== "touch" || event.isPrimary) return;
      event.preventDefault();
      activate(event);
    });
  }

  positionBearing(x, y) {
    if (this.bearing.hidden) return;
    const position = `${Math.round(x)}px ${Math.round(y)}px`;
    if (position !== this.lastPosition) {
      this.bearing.style.translate = position;
      this.lastPosition = position;
    }
  }

  setPaused(paused, genes) {
    if (paused) {
      this.returnFocus = this.root.contains(document.activeElement)
        ? document.activeElement
        : this.buttons.pause;
      this.closePause = showPause(genes, this.onTogglePause);
    } else {
      this.closePause?.();
      this.closePause = null;
      this.returnFocus?.focus({ preventScroll: true });
    }
  }

  update(state, time) {
    if (this.bearing.hidden === !!state.hint) this.bearing.hidden = !state.hint;
    if (state.hint) {
      this.bearing.classList.toggle("danger", state.hint.danger);
      this.bearing.style.transform = `rotate(${state.hint.angle}rad) translateX(54px)`;
    }
    if (this.previousEnergy !== state.energy) {
      this.previousEnergy = state.energy;
      this.fill.style.width = (state.energy / state.maxEnergy) * 100 + "%";
      this.track.setAttribute("aria-valuenow", state.energy);
    }
    setText(this.energy, state.energyLabel + " / " + state.maxEnergy);
    if (this.root.dataset.energy !== state.energyState) this.root.dataset.energy = state.energyState;
    setText(this.caption, state.energyCaption);
    setText(this.score, state.score);
    setText(this.temperature, state.temperature);
    if (this.temperature.dataset.stress !== state.temperatureStress)
      this.temperature.dataset.stress = state.temperatureStress;
    setText(this.lineage, state.lineage);
    setText(this.buttons.traits, "Traits " + state.genes.length + "/3 · Help");
    for (const [name, action] of Object.entries(state.actions)) {
      const button = this.buttons[name];
      if (button.disabled === action.enabled) button.disabled = !action.enabled;
      setText(button.querySelector("small"), action.detail);
    }
    const urgent = state.hint?.danger;
    const notice = time < this.messageUntil ? this.notice : "";
    setText(this.offer, state.offer);
    setText(this.message, urgent ? "Follow red to escape" : notice);
    this.message.classList.toggle("danger", !!urgent);
  }

  notify(text, time) {
    this.notice = text;
    this.messageUntil = time + 3500;
  }

  destroy() {
    this.closePause?.();
    this.root.remove();
  }
}
