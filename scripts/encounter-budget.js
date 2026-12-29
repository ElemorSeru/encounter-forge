import { MIN_ENEMY_HP, estimateCreatureProfile } from "./combat-estimator.js";

export function allocateDamage(creatures, target, context) {
  if (!Number.isFinite(target) || target < 0) throw new Error("Invalid group damage target");
  if (!creatures.length) return [];
  const weights = creatures.map(creature => estimateCreatureProfile(creature, context).dpr);
  if (weights.some(value => !Number.isFinite(value) || value < 0)) throw new Error("Invalid creature damage estimate");
  const largest = Math.max(...weights);
  const shares = weights.map(value => largest ? value / largest : 1);
  const total = shares.reduce((sum, value) => sum + value, 0);
  return weights.map((baseDPR, i) => ({ baseDPR, target: target * shares[i] / total }));
}

export function allocateHitPoints(creatures, target, minimum = MIN_ENEMY_HP) {
  if (!Number.isSafeInteger(minimum) || minimum < 1) throw new Error("Invalid minimum HP");
  if (!creatures.length) return [];
  const total = Math.max(creatures.length * minimum, Math.round(target));
  const values = creatures.map(c => Math.max(1, c.stats.hp));
  const shares = Array(creatures.length).fill(0);
  let remaining = total;
  let active = values.map((_, i) => i);
  while (active.length) {
    const weight = active.reduce((sum, i) => sum + values[i], 0);
    const small = active.filter(i => remaining * values[i] / weight < minimum);
    if (!small.length) {
      for (const i of active) shares[i] = remaining * values[i] / weight;
      break;
    }
    for (const i of small) { shares[i] = minimum; remaining -= minimum; }
    active = active.filter(i => !small.includes(i));
  }
  const result = shares.map(Math.floor);
  const order = shares.map((value, i) => ({ i, fraction: value - result[i] }))
    .sort((a, b) => b.fraction - a.fraction || a.i - b.i);
  const leftover = total - result.reduce((sum, hp) => sum + hp, 0);
  for (let i = 0; i < leftover; i++) result[order[i].i]++;
  return result;
}
