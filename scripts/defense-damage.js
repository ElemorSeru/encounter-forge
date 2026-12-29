import { saveFailureFromDistribution } from "./save-distribution.js";

const moments = new Map();

export function damageMoments(formula, bonus = 0) {
  if (Array.isArray(formula)) {
    if (!formula.length || formula.length > 20 || bonus || formula.some(value => typeof value !== "string")) throw new Error("Invalid mixed damage formulas");
    const parts = formula.map(value => damageMoments(value, 0));
    const mean = parts.reduce((sum, part) => sum + part.mean, 0);
    const odd = (1 - parts.reduce((product, part) => product * (1 - 2 * (part.mean - 2 * part.half)), 1)) / 2;
    return { mean, half: (mean - odd) / 2, critical: parts.reduce((sum, part) => sum + part.critical, 0) };
  }
  const key = `${formula}:${bonus}`;
  if (moments.has(key)) return moments.get(key);
  const text = String(formula).replace(/\s+/g, "");
  if (!Number.isInteger(bonus) || !/^(\d+d\d+|\d+)([+-]\d+)?$/i.test(text)) throw new Error("Unsupported defense damage formula");
  const match = text.match(/^(\d+)d(\d+)([+-]\d+)?$/i);
  const count = match ? Number(match[1]) : 0, sides = match ? Number(match[2]) : 0;
  if (match && (count < 1 || count > 100 || sides < 1 || sides > 100)) throw new Error("Defense damage dice exceed supported limits");
  const flat = bonus + (match ? Number(match[3] || 0) : text.split(/(?=[+-])/).reduce((sum, term) => sum + Number(term), 0));
  const average = (dice, half = false) => {
    const mean = dice * (sides + 1) / 2 + flat;
    if (dice + flat >= 0) {
      const odd = (1 - (sides % 2 ? -1 / sides : 0) ** dice * (flat % 2 ? -1 : 1)) / 2;
      return half ? mean / 2 - odd / 2 : mean;
    }
    if (dice * sides + flat <= 0) return 0;
    let chances = [1];
    for (let die = 0; die < dice; die++) {
      const next = Array(chances.length + sides).fill(0);
      for (let sum = 0; sum < chances.length; sum++) {
        for (let face = 1; face <= sides; face++) next[sum + face] += chances[sum] / sides;
      }
      chances = next;
    }
    return chances.reduce((total, chance, sum) => total + chance * (half ? Math.floor(Math.max(0, sum + flat) / 2) : Math.max(0, sum + flat)), 0);
  };
  const result = { mean: average(count), half: average(count, true), critical: average(count * 2) };
  if (moments.size >= 256) moments.clear();
  moments.set(key, result);
  return result;
}

export function expectedDefenseDamage(formula, { bonus = 0, attackBonus, dc, save, onSave = "none", defenses, targets = 1 } = {}) {
  if (!Array.isArray(defenses) || !defenses.length || defenses.length > 10 || !Number.isFinite(targets) || targets < 1) {
    throw new Error("Declare one to ten target defenses and a positive target count");
  }
  const attack = attackBonus !== undefined;
  if (attack ? !Number.isFinite(attackBonus) || dc !== undefined || targets !== 1
    : !Number.isFinite(dc) || !["str", "dex", "con", "int", "wis", "cha"].includes(save) || !["none", "half", "full"].includes(onSave)) {
    throw new Error("Unsupported attack or saving throw declaration");
  }
  const damage = damageMoments(formula, bonus);
  const sum = defenses.reduce((total, target) => {
    if (!target || Object.keys(target).some(key => !["ac", "saves", "saveRolls"].includes(key))) throw new Error("Unsupported target defense");
    if (attack) {
      if (!Number.isFinite(target.ac)) throw new Error("Missing target AC");
      const hit = Math.max(0.05, Math.min(0.95, (21 - Math.ceil(target.ac - attackBonus)) / 20));
      return total + (hit - 0.05) * damage.mean + 0.05 * damage.critical;
    }
    if (!target.saveRolls?.[save] && !Number.isFinite(target.saves?.[save])) throw new Error(`Missing target ${save} save`);
    const failure = target.saveRolls?.[save] ? saveFailureFromDistribution(dc, target.saveRolls[save])
      : Math.max(0, Math.min(1, (Math.ceil(dc - target.saves[save]) - 1) / 20));
    const success = onSave === "none" ? 0 : onSave === "half" ? damage.half : damage.mean;
    return total + failure * damage.mean + (1 - failure) * success;
  }, 0);
  return sum * Math.min(targets, defenses.length) / defenses.length;
}
