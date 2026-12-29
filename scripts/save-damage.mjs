import { distribution, parseDamage, saveFailure } from "./probability.mjs";
import { applySaveParts, validateSaveRounding } from "./damage-parts.mjs";
import { combatDefenses } from "./party-defenses.js";
import { saveFailureFromDistribution } from "./save-distribution.js";

export function expectedSaveDamage(action, target, rounding = "per-type") {
  validateSaveRounding(rounding);
  if (action.kind !== "save" || !["none", "half", "full"].includes(action.onSave)) throw new Error("Expected damage needs a saving throw");
  const defense = combatDefenses(target);
  const failure = defense.saveRolls?.[action.save]
    ? saveFailureFromDistribution(action.dc, defense.saveRolls[action.save]) : saveFailure(action.dc, defense.saves[action.save]);
  const groups = new Map();
  for (const part of action.damageParts || [{ damage: action.damage, damageType: action.damageType }]) {
    const parsed = parseDamage(part.damage), group = groups.get(part.damageType) || { dice: [], flat: 0 };
    group.dice.push(...parsed.dice); group.flat += parsed.flat;
    groups.set(part.damageType, group);
  }
  const rolls = [...groups].map(([damageType, group]) => {
    const dice = group.dice.map(die => `1d${die.sides}`).join("+");
    const formula = dice ? `${dice}${group.flat < 0 ? "" : "+"}${group.flat}` : String(group.flat);
    return { damageType, outcomes: distribution(formula) };
  });
  const mean = failed => {
    let total = 0, fractions = [1, 0, 0, 0];
    for (const part of rolls) {
      const residues = [0, 0, 0, 0];
      for (const outcome of part.outcomes) {
        const amount = applySaveParts([{ damageType: part.damageType, amount: outcome.value }], target, failed, action.onSave, rounding)[0].amount;
        total += amount * outcome.chance;
        residues[Math.round(amount * 4) % 4] += outcome.chance;
      }
      const combined = [0, 0, 0, 0];
      for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) combined[(a + b) % 4] += fractions[a] * residues[b];
      fractions = combined;
    }
    return total - fractions.reduce((sum, chance, residue) => sum + chance * residue / 4, 0);
  };
  return failure * mean(true) + (1 - failure) * mean(false);
}
