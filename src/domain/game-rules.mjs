export const MAX_ENERGY = 200;
export const DIVISION_ENERGY = 150;
export const BURST_ENERGY = 30;
export const CONJUGATION_RANGE = 140;
export const MAX_GENES = 3;

export function canControlCell({ alive, dying, fissioning, showingInstructions, paused }) {
  return alive && !dying && !fissioning && !showingInstructions && !paused;
}

export function getSwimmingSpeed(genes) {
  let speed = 280;
  if (genes.has("FLAGELLUM")) speed *= 1.4;
  if (genes.has("MEMBRANE")) speed *= 0.85;
  return speed;
}

export function getRunScore(elapsedMs, divisionCount = 0) {
  return divisionCount * 1000 + Math.floor(elapsedMs / 1000);
}

export function findConjugationTarget(player, cells, activeGenes) {
  let nearest = null;
  let nearestDistance = CONJUGATION_RANGE;
  for (const cell of cells) {
    if (!cell.active || ![...cell.genes].some((key) => !activeGenes.has(key))) continue;
    const distance = Math.hypot(player.x - cell.x, player.y - cell.y);
    if (distance < nearestDistance) {
      nearest = cell;
      nearestDistance = distance;
    }
  }
  return nearest;
}

export const descendantCount = (n) => n + (n === 1 ? " descendant" : " descendants");
export const CHASE_RANGE = 300;
export function inDanger({ player, predator, engulfing }) {
  return (
    !!engulfing || (!!predator && Math.hypot(player.x - predator.x, player.y - predator.y) < CHASE_RANGE)
  );
}
export function burstTargets({ player, npcCells, activeGenes }) {
  const range = activeGenes.has("TOXIN") ? 210 : 140;
  return {
    range,
    targets: npcCells.filter((c) => c.active && Math.hypot(player.x - c.x, player.y - c.y) < range),
  };
}

export function getAbilityAvailability(state, conjugationTarget) {
  const controllable = canControlCell(state);
  return {
    divide: controllable && !state.conjTarget && !inDanger(state) && state.energy > DIVISION_ENERGY,
    burst: controllable && !state.conjTarget && state.energy >= BURST_ENERGY && state.bacterioTimer <= 0,
    conjugate: controllable && state.activeGenes.size < MAX_GENES && !state.conjTarget && !!conjugationTarget,
    tumble: controllable && !state.tumbling,
  };
}

export function getUsefulGene(target, activeGenes) {
  return target ? [...target.genes].find((key) => !activeGenes.has(key)) : null;
}

export function getEnergyDrain(genes, temperature, speed) {
  const baseline = 1 + (genes.has("FLAGELLUM") ? 0.1 : 0) + speed * 0.003;
  const hot = temperature > 42;
  const cold = temperature < 30;
  if (!hot && !cold) return baseline;
  return baseline * (genes.has(hot ? "HSP" : "CSP") ? 2 : 4);
}
