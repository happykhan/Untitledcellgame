import { test } from "node:test";
import assert from "node:assert/strict";
import {
  findConjugationTarget,
  getAbilityAvailability,
  getRunScore,
  getSwimmingSpeed,
  getEnergyDrain,
} from "../src/domain/game-rules.mjs";
import createHudState from "../src/ui/create-hud-state.mjs";
import { createWorldRenderState } from "../src/rendering/create-world-render-state.mjs";
import { loadScoreboard, saveRunScore } from "../src/domain/score-store.mjs";

function state(changes = {}) {
  return {
    alive: true,
    dying: false,
    fissioning: false,
    paused: false,
    showingInstructions: false,
    tumbling: false,
    energy: 150,
    bacterioTimer: 0,
    activeGenes: new Set(),
    conjTarget: null,
    player: { x: 0, y: 0 },
    predator: { x: 300, y: 300 },
    daughters: [],
    npcCells: [],
    elapsedMs: 12000,
    killCount: 2,
    temp: 37,
    divisionCount: 0,
    foodGroup: { getChildren: () => [] },
    geneGroup: { getChildren: () => [] },
    fissionScale: { x: 1, y: 1 },
    ...changes,
  };
}

test("HUD and commands share exact division and burst thresholds", () => {
  for (const energy of [0, 29.99, 30, 149.99, 150, 150.01, 200]) {
    const run = state({ energy });
    const available = getAbilityAvailability(run, null);
    const hud = createHudState(run);
    assert.equal(hud.actions.divide.enabled, available.divide);
    assert.equal(hud.actions.burst.enabled, available.burst);
    assert.equal(available.divide, energy > 150);
    assert.equal(available.burst, energy >= 30);
  }
});

test("all gameplay actions are gated during pause, instructions, division and death", () => {
  for (const change of [
    { paused: true },
    { showingInstructions: true },
    { fissioning: true },
    { alive: false },
    { dying: true },
  ]) {
    const available = getAbilityAvailability(state({ energy: 200, ...change }), {});
    assert.ok(Object.values(available).every((value) => !value));
  }
});

test("conjugation selects the nearest live cell with an unowned gene inside range", () => {
  const duplicate = { x: 5, y: 0, active: true, genes: new Set(["HSP"]) };
  const useful = { x: 60, y: 0, active: true, genes: new Set(["HSP", "TOXIN"]) };
  const distant = { x: 140, y: 0, active: true, genes: new Set(["CSP"]) };
  const dead = { x: 1, y: 0, active: false, genes: new Set(["CSP"]) };
  assert.equal(
    findConjugationTarget({ x: 0, y: 0 }, [duplicate, distant, dead, useful], new Set(["HSP"])),
    useful,
  );
  assert.equal(findConjugationTarget({ x: 0, y: 0 }, [duplicate, distant, dead], new Set(["HSP"])), null);
});

test("swimming speed composes gene effects consistently for keyboard and held steering", () => {
  assert.equal(getSwimmingSpeed(new Set()), 280);
  assert.equal(getSwimmingSpeed(new Set(["FLAGELLUM", "MEMBRANE"])), 280 * 1.4 * 0.85);
});

test("render snapshots contain appearance only and cannot mutate physics or gene ownership", () => {
  const run = state({
    activeGenes: new Set(["HSP"]),
    player: { x: 20, y: 30, rotation: 0, body: { velocity: { x: 10, y: 20 } } },
  });
  const snapshot = createWorldRenderState(run);
  assert.equal(snapshot.player.body, undefined);
  snapshot.player.x = 500;
  snapshot.activeGenes.clear();
  snapshot.fissionScale.x = 0;
  assert.equal(run.player.x, 20);
  assert.equal(run.activeGenes.size, 1);
  assert.equal(run.fissionScale.x, 1);
});

test("lineage scoring rewards reproduction rather than kills and agrees with the HUD", () => {
  assert.equal(getRunScore(12999, 2), 2012);
  const hud = createHudState(state({ elapsedMs: 12999, divisionCount: 2, killCount: 99 }));
  assert.equal(hud.score, 2012);
});

test("score storage rejects malformed records and preserves the best twenty", () => {
  const values = new Map();
  const storage = { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value) };
  values.set("ucg_lineage_scores", JSON.stringify([null, {}, { name: "bad", score: 1 }]));
  assert.deepEqual(loadScoreboard(storage).scores, []);
  for (let score = 0; score < 25; score++)
    saveRunScore({ name: "test", score, elapsed: score, kills: 0 }, storage);
  const result = loadScoreboard(storage);
  assert.equal(result.scores.length, 20);
  assert.equal(result.scores[0].score, 24);
  assert.equal(result.scores[19].score, 5);
  assert.equal(result.lastName, "test");
});

test("unavailable storage never prevents another run", () => {
  const storage = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("blocked");
    },
  };
  assert.deepEqual(loadScoreboard(storage), { scores: [], lastName: "" });
  assert.doesNotThrow(() => saveRunScore({ name: "test", score: 10, elapsed: 1, kills: 0 }, storage));
});

test("temperature traits have a measurable benefit, while motility has an energy cost", () => {
  const noGenes = new Set();
  assert.equal(getEnergyDrain(new Set(["HSP"]), 55, 100), getEnergyDrain(noGenes, 55, 100) / 2);
  assert.equal(getEnergyDrain(new Set(["CSP"]), 15, 100), getEnergyDrain(noGenes, 15, 100) / 2);
  assert.equal(getEnergyDrain(new Set(["HSP"]), 15, 100), getEnergyDrain(noGenes, 15, 100));
  assert.ok(getEnergyDrain(new Set(["FLAGELLUM"]), 37, 100) > getEnergyDrain(noGenes, 37, 100));
});

test("the conjugation action previews the exact useful donor trait", () => {
  const run = state({
    activeGenes: new Set(["HSP"]),
    npcCells: [{ x: 20, y: 0, active: true, genes: new Set(["HSP", "FLAGELLUM"]) }],
  });
  assert.equal(createHudState(run).actions.gene.detail, "Copy Motility");
});

test("danger overrides food and division cues and points away from the predator", () => {
  const run = state({
    foodGroup: {
      getChildren: () => [
        { active: false, x: 1, y: 0 },
        { active: true, x: 0, y: 20 },
        { active: true, x: 40, y: 0 },
      ],
    },
  });
  assert.deepEqual(createHudState(run).hint, { angle: Math.PI / 2, danger: false });
  run.energy = 170;
  assert.equal(createHudState(run).hint, null);
  run.predator = { x: 85, y: 0 };
  assert.deepEqual(createHudState(run).hint, { angle: Math.PI, danger: true });
});

test("status and prompt agree at the division threshold and during a chase", () => {
  const run = state({ energy: 150.03, divisionCount: 1 });
  const ready = createHudState(run);
  assert.equal(ready.energyLabel, "150+");
  assert.equal(ready.lineage, "1 descendant");
  run.predator = { x: 100, y: 0 };
  const danger = createHudState(run);
  assert.equal(danger.actions.divide.enabled, false);
  assert.match(danger.actions.divide.detail, /clear/);
  assert.doesNotMatch(danger.energyCaption, /divide/i);
});

test("copy preview includes costs, then shows progress", () => {
  const donor = { x: 20, y: 0, active: true, genes: new Set(["MEMBRANE"]) };
  const run = state({ npcCells: [donor] });
  assert.match(createHudState(run).offer, /15% speed/);
  donor.genes = new Set(["FLAGELLUM"]);
  assert.match(createHudState(run).offer, /energy/);
  run.conjTarget = donor;
  run.conjTimer = 900;
  run.conjDuration = 1800;
  assert.match(createHudState(run).actions.gene.detail, /50%/);
});

test("renaming a completed run updates its record without duplicating it", () => {
  const values = new Map();
  const storage = { getItem: (k) => values.get(k), setItem: (k, v) => values.set(k, v) };
  const run = { id: "one", name: "ANON", score: 1005, elapsed: 5, kills: 0, divisions: 1 };
  assert.equal(saveRunScore(run, storage), "saved");
  assert.equal(loadScoreboard(storage).scores.length, 1);
  saveRunScore({ ...run, name: "Alex" }, storage);
  assert.deepEqual(loadScoreboard(storage).scores, [{ ...run, name: "Alex" }]);
});

test("donor stays selected until it leaves range, and Burst explains disabled states", () => {
  const donor = { active: true, x: 85, y: 0, genes: new Set(["HSP"]) };
  const near = { active: true, x: 35, y: 0, genes: new Set(["CSP"]) };
  const run = state({ npcCells: [donor, near], offeredDonor: donor });
  let hud = createHudState(run);
  assert.equal(hud.offeredDonor, donor);
  assert.match(hud.actions.burst.detail, /donor/);
  donor.x = 145;
  assert.equal(createHudState(run).offeredDonor, near);
  run.energy = 23;
  assert.match(createHudState(run).actions.burst.detail, /Need/);
  run.energy = 90;
  run.conjTarget = near;
  run.conjTimer = 0;
  run.conjDuration = 1800;
  assert.equal(createHudState(run).actions.burst.enabled, false);
  assert.equal(getAbilityAvailability(run, near).burst, false);
});
