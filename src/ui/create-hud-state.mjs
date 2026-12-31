import { GENES } from "../config.mjs";
import {
  findConjugationTarget,
  getUsefulGene,
  getAbilityAvailability,
  getRunScore,
  MAX_ENERGY,
  DIVISION_ENERGY,
  BURST_ENERGY,
  MAX_GENES,
  inDanger,
  burstTargets,
  descendantCount,
} from "../domain/game-rules.mjs";

export function survivalHint({ player, predator, foodGroup, engulfing, energy }) {
  const dx = player.x - predator.x;
  const dy = player.y - predator.y;
  if (inDanger({ player, predator, engulfing })) return { angle: Math.atan2(dy, dx), danger: true };
  if (energy > DIVISION_ENERGY) return null;
  let nearest = Infinity,
    angle;
  for (const food of foodGroup.getChildren()) {
    if (!food.active) continue;
    const x = food.x - player.x,
      y = food.y - player.y;
    const distance = x * x + y * y;
    if (distance < nearest) {
      nearest = distance;
      angle = Math.atan2(y, x);
    }
  }
  return nearest === Infinity ? null : { angle, danger: false };
}

export default function createHudState(state) {
  // A nearer cell must not silently replace the donor the player is reading.
  const retained =
    state.offeredDonor && findConjugationTarget(state.player, [state.offeredDonor], state.activeGenes);
  const target =
    retained ||
    findConjugationTarget(state.player, [...state.daughters, ...state.npcCells], state.activeGenes);
  const available = getAbilityAvailability(state, target);
  const donorGene = getUsefulGene(state.conjTarget || target, state.activeGenes);
  const energy = Math.max(0, Math.floor(state.energy));
  const hint = survivalHint(state);
  const { targets } = burstTargets(state);
  const count = targets.length;
  const progress = state.conjTarget ? Math.floor((100 * state.conjTimer) / state.conjDuration) : 0;
  const donor = GENES[donorGene];
  const offer = donor && !state.conjTarget && available.conjugate ? donor.desc + " · " + donor.short : "";
  const temperatureStress = state.temp > 42 ? "hot" : state.temp < 30 ? "cold" : "none";
  const temperatureLabels = { hot: "Heat stress", cold: "Cold stress", none: "Optimal" };
  return {
    hint,
    offer,
    offeredDonor: available.conjugate ? target : null,
    energyLabel: energy === DIVISION_ENERGY && state.energy > energy ? "150+" : String(energy),
    energy,
    maxEnergy: MAX_ENERGY,
    divisionPercent: (DIVISION_ENERGY / MAX_ENERGY) * 100,
    energyState: state.energy < 30 ? "low" : state.energy > DIVISION_ENERGY ? "ready" : "normal",
    energyCaption: hint?.danger
      ? "Predator nearby"
      : state.conjTarget
        ? "Stay close to copy"
        : state.fissioning
          ? "Dividing…"
          : state.energy > DIVISION_ENERGY
            ? "Ready to divide"
            : state.energy < 30
              ? "Low energy · find food"
              : "Follow gold to food",
    score: getRunScore(state.elapsedMs, state.divisionCount),
    temperature: `${Math.round(state.temp)}°C · ${temperatureLabels[temperatureStress]}`,
    temperatureStress,
    lineage: descendantCount(state.divisionCount || 0),
    genes: [...state.activeGenes].map((key) => ({ key, ...GENES[key] })),
    actions: {
      divide: {
        enabled: available.divide,
        detail: hint?.danger
          ? "Swim clear"
          : state.conjTarget
            ? "Finish copying"
            : state.fissioning
              ? "Dividing…"
              : available.divide
                ? "Ready"
                : `Over ${DIVISION_ENERGY}`,
      },
      burst: {
        enabled: available.burst,
        detail:
          state.bacterioTimer > 0
            ? `${Math.ceil(state.bacterioTimer / 1000)}s cooldown`
            : state.conjTarget
              ? "Copying DNA"
              : state.energy < BURST_ENERGY
                ? "Need 30 energy"
                : targets.includes(target) && available.conjugate
                  ? "Hits donor · −30"
                  : count
                    ? `${count} in range · −${BURST_ENERGY}`
                    : "No rivals",
      },
      gene: {
        enabled: available.conjugate,
        detail: state.conjTarget
          ? `Copying ${progress}%`
          : state.activeGenes.size >= MAX_GENES
            ? "Slots full"
            : target
              ? `Copy ${GENES[donorGene].desc}`
              : "Get closer",
      },
      tumble: { enabled: available.tumble, detail: "Turn in place" },
    },
  };
}
