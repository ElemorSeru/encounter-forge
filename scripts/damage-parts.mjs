import { parseDamage } from "./probability.mjs";

export const damageTypes = new Set(["acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic", "piercing", "poison", "psychic", "radiant", "slashing", "thunder"]);

export function rollSaveParts(action, rng) {
  const groups = new Map();
  for (const part of action.damageParts) {
    const { dice, flat } = parseDamage(part.damage);
    let amount = flat;
    for (const die of dice) amount += 1 + Math.floor(rng() * die.sides);
    groups.set(part.damageType, (groups.get(part.damageType) || 0) + amount);
  }
  return [...groups].map(([damageType, amount]) => ({ damageType, amount: Math.max(0, amount) }));
}

export function validateSaveRounding(rounding) {
  if (!["per-type", "native-total", "native-resistance"].includes(rounding)) throw new Error("Unknown save rounding profile");
}

export function applySaveParts(parts, target, failed, onSave, rounding = "per-type") {
  validateSaveRounding(rounding);
  return parts.map(part => {
    let amount = part.amount;
    if (target.immunities?.includes(part.damageType) || (!failed && !["half", "full"].includes(onSave))) amount = 0;
    if (!failed && onSave === "half") amount = rounding === "per-type" ? Math.floor(amount / 2) : amount / 2;
    if (target.resistances?.includes(part.damageType)) amount = rounding === "native-total" ? amount / 2 : Math.floor(amount / 2);
    if (target.vulnerabilities?.includes(part.damageType)) amount *= 2;
    return { ...part, amount };
  });
}

export function rollAttackParts(action, target, rng, critical, source) {
  const groups = new Map();
  for (const part of action.damageParts) {
    if (part.requiresMark && (source.concentration?.id !== part.requiresMark || source.concentration.target !== target.id)) continue;
    const magical = !!action.spell || (part.magical ?? action.magical), key = `${part.damageType}:${magical}`;
    if (!groups.has(key)) groups.set(key, { damageType: part.damageType, magical, amount: 0 });
    if (target.immunities?.includes(part.damageType)) continue;
    const { dice, flat } = parseDamage(part.damage);
    let value = flat;
    for (let copy = 0; copy < (critical ? 2 : 1); copy++) for (const die of dice) value += 1 + Math.floor(rng() * die.sides);
    groups.get(key).amount += value;
  }
  return [...groups.values()].map(part => {
    let amount = Math.max(0, part.amount);
    if (target.resistances?.includes(part.damageType)
      || (part.magical === false && target.nonmagicalAttackResistances?.includes(part.damageType))) amount = Math.floor(amount / 2);
    if (target.vulnerabilities?.includes(part.damageType)) amount *= 2;
    return { ...part, amount };
  });
}
