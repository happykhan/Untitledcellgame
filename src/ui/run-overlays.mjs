import { descendantCount } from "../domain/game-rules.mjs";
import { GENES } from "../config.mjs";

// Keep the action outside the scroll area, including when a phone keyboard is open.
export function openSheet(id, content, button, onAction, dismissible = false) {
  const sheet = document.createElement("dialog");
  sheet.id = id;
  sheet.className = "sheet";
  sheet.setAttribute("aria-labelledby", id + "-title");
  sheet.innerHTML = `<div class="sheet-body"><div class="sheet-scroll" tabindex="0">${content}</div>${button}</div>`;
  document.body.appendChild(sheet);
  const action = sheet.querySelector(".primary");
  const viewport = globalThis.visualViewport;
  const fit = () => {
    if (viewport && viewport.scale === 1) {
      sheet.style.height = viewport.height + "px";
      sheet.style.top = viewport.offsetTop + "px";
    }
  };
  const close = () => {
    viewport?.removeEventListener("resize", fit);
    viewport?.removeEventListener("scroll", fit);
    sheet.remove();
  };
  const finish = () => {
    if (!sheet.open) return;
    close();
    onAction();
  };
  sheet.addEventListener("cancel", (e) => {
    e.preventDefault();
    if (dismissible) finish();
  });
  action.addEventListener("click", finish);
  viewport?.addEventListener("resize", fit);
  viewport?.addEventListener("scroll", fit);
  fit();
  sheet.showModal();
  action.focus({ preventScroll: true });
  sheet.querySelector(".sheet-scroll").scrollTop = 0;
  return { sheet, close };
}

const keyGuide = "Swim with WASD or arrows. Hold left click to follow the cursor. Tap Space to tumble · C to copy · B to burst · F to divide";
const touchGuide = "Drag the water to swim. Lift to coast. Tap abilities with your other thumb.";
const guide = `<ol class="field-guide">
<li><i class="specimen rod" aria-hidden="true"></i><span><b>You’re the gold cell.</b> You turn before swimming.</span></li>
<li><i class="specimen nutrient" aria-hidden="true"></i><span><b>Follow the gold arrow.</b> Orange food adds 22 energy.</span></li>
<li><i class="specimen dna" aria-hidden="true"></i><span><b>Collect DNA diamonds.</b> Conjugate with the circled cell.</span></li>
<li><i class="specimen escape" aria-hidden="true"></i><span><b>Follow the red arrow</b> to escape the predator.</span></li>
</ol>`;
const goal = "Divide above 150 energy. Pass on traits and earn 1,000 points.";

const usesTouch = () => window.matchMedia("(pointer: coarse)").matches;
export function showInstructions({ onStart }) {
  const isMobile = usesTouch();
  return openSheet(
    "cell-intro",
    `<h1 id="cell-intro-title">Live. Adapt. Multiply.</h1>
 <p class="lead">${isMobile ? touchGuide : keyGuide}</p>${guide}<p class="objective">${goal}</p>`,
    '<button class="primary intro-start">Start swimming</button>',
    onStart,
  ).close;
}

export function showPause(genes, onResume) {
  const group = (owned) =>
    Object.entries(GENES)
      .filter(([key]) => genes.has(key) === owned)
      .map(([, g]) => `<li><b>${g.desc}</b> ${g.effect}</li>`)
      .join("");
  const touch = usesTouch();
  return openSheet(
    "pause",
    `<h1 id="pause-title">Paused</h1>
 <p class="lead">${touch ? touchGuide : keyGuide}</p>
 <h2>Carried traits · ${genes.size}/3</h2>
 ${genes.size ? `<ul class="trait-guide">${group(true)}</ul>` : "<p>Collect a DNA diamond or copy a trait from the circled cell.</p>"}
 <h2>Other traits</h2><ul class="trait-guide">${group(false)}</ul>
 <h2>How to play</h2>${guide}
 <p>${goal}</p><p>Tumble turns your cell in place. Burst costs 30 energy and clears nearby rivals. It won’t stop the predator.</p>
 <p>Stay close for 1.8 seconds to copy a trait. Your neighbour keeps it too.</p>
 <p>${touch ? keyGuide : touchGuide}</p>`,
    '<button class="primary" data-action="resume">Resume swimming</button>',
    onResume,
    true,
  ).close;
}

export function showGameOver({
  reason,
  elapsed,
  divisions,
  score,
  scores,
  lastName,
  inherited,
  runId,
  saved,
  rename,
  onPlayAgain,
}) {
  const predation = reason === "LYSED BY PREDATOR";
  const legacy = inherited.length
    ? "Passed on " + inherited.join(", ") + "."
    : divisions
      ? "Your descendants inherited no traits."
      : "Divide above 150 energy to start your lineage.";
  const tip = predation
    ? "The predator caught you. Follow the red arrow to escape sooner."
    : "Out of energy. Follow gold to food. Heat and cold drain energy faster.";
  const { sheet, close } = openSheet(
    "results",
    `
 <h1 id="results-title">${descendantCount(divisions)}</h1>
 <p class="lead">${legacy}</p>
 <p class="result-stats">${score.toLocaleString()} points · ${elapsed}s survived</p>
 <p>${tip}</p>
 <label for="ucg-name">Name on this device</label>
 <input id="ucg-name" type="text" maxlength="16" autocomplete="off" placeholder="ANON" enterkeyhint="done">
 <p role="status"></p>
 <h2>Best runs on this device</h2><ol class="scores"></ol>`,
    '<button class="primary" id="ucg-submit">Play again</button>',
    onPlayAgain,
  );
  const input = sheet.querySelector("input"),
    list = sheet.querySelector("ol"),
    status = sheet.querySelector("[role=status]");
  input.value = lastName === "ANON" ? "" : lastName;
  const rank = scores.findIndex((row) => row.id === runId) + 1;
  const updateStatus = (value) => {
    status.textContent =
      value === "saved"
        ? "Saved on this device" + (rank ? " · Rank " + rank : "")
        : value === "unranked"
          ? "Outside this device’s top 20 · run not saved"
          : "Storage unavailable · run not saved";
  };
  updateStatus(saved);
  let current;
  for (const [i, row] of scores.entries()) {
    if (i >= 5 && row.id !== runId) continue;
    const li = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = row.name || "ANON";
    if (row.id === runId) {
      current = name;
      li.className = "current";
    }
    const detail = document.createElement("span");
    detail.textContent = row.score.toLocaleString() + " pts · " + descendantCount(row.divisions || 0);
    li.append(i + 1 + ".", name, detail);
    list.append(li);
  }
  if (!scores.length) list.textContent = "No saved runs yet.";
  input.addEventListener("input", () => {
    const name = input.value.trim() || "ANON";
    if (current) current.textContent = name;
    updateStatus(rename(name));
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      input.blur();
    }
  });
  return close;
}
