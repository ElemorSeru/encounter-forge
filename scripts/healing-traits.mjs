export const TURN_HEALING = {
  regeneration: { amount: 10, stoppedBy: ["acid", "fire"] },
  verdant_growth: { amount: 5 },
  legendary_construct_rebuild: { amount: 10, belowHalf: true }
};
export const KNOCKOUT_HEALING = { legendary_regen: 20 };
const HEAL_TURNS = 1.2, GROUP_FALLOFF = 1.3, BELOW_HALF = 0.6;
const BURNABLE = 0.5;

export function turnHealing(creature) {
  return (creature.traits ?? []).filter(trait => Object.hasOwn(TURN_HEALING, trait.id)).map(trait => structuredClone(TURN_HEALING[trait.id]));
}

export function healingHP(creature, { rounds, enemies }) {
  const turns = HEAL_TURNS * Math.max(0, rounds - 1) / Math.max(1, enemies) ** GROUP_FALLOFF;
  const perTurn = turnHealing(creature).reduce((sum, source) => sum + source.amount * (source.belowHalf ? BELOW_HALF : 1) * (source.stoppedBy ? BURNABLE : 1), 0);
  return Math.round(perTurn * turns);
}

export function knockoutHealing(creature) {
  return (creature.traits ?? []).reduce((sum, trait) => sum + (KNOCKOUT_HEALING[trait.id] ?? 0), 0);
}
