import { expectedAttack, parseDamage } from "./probability.mjs";
import { expectedSaveDamage } from "./save-damage.mjs";
import { canAffect } from "./combat-conditions.mjs";

const means = new Map();

function meanDamage(action, target, rounding) {
  if (!["attack", "save"].includes(action.kind) || ((!action.damage || action.damage === "0") && !action.damageParts)) return 0;
  const formula = action.woundedDamage && target.hp < target.maxHP ? action.woundedDamage : action.damage;
  const key = JSON.stringify([rounding, action.kind, formula, action.damageParts, action.damageType, action.dc, action.save,
    action.onSave, action.bonus, action.bonusOutcomes, action.critical, action.strikes, action.magical, !!action.spell, target.ac,
    target.saves?.[action.save], target.preparedSaves?.[action.save], target.resistances, target.immunities,
    target.vulnerabilities, target.nonmagicalAttackResistances]);
  if (means.has(key)) return means.get(key);
  let value = 0;
  if (action.kind === "save") value = expectedSaveDamage({ ...action, onSave: action.onSave || "none",
    ...(action.damageParts ? {} : { damage: formula }) }, target, rounding);
  else if (action.kind === "attack") {
    const groups = new Map();
    for (const part of action.damageParts || [{ damage: formula, damageType: action.damageType }]) {
      const magical = !!action.spell || (part.magical ?? action.magical), id = `${part.damageType}:${magical}`;
      const group = groups.get(id) || { damageType: part.damageType, magical, dice: [], flat: 0 };
      const parsed = parseDamage(part.damage); group.dice.push(...parsed.dice); group.flat += parsed.flat; groups.set(id, group);
    }
    for (const group of groups.values()) {
      if (target.immunities?.includes(group.damageType)) continue;
      const dice = group.dice.map(die => `1d${die.sides}`).join("+");
      const damage = dice ? `${dice}${group.flat < 0 ? "" : "+"}${group.flat}` : String(group.flat);
      const resistance = target.resistances?.includes(group.damageType)
        || (group.magical === false && target.nonmagicalAttackResistances?.includes(group.damageType));
      value += (action.bonusOutcomes || [{ value: action.bonus, chance: 1 }]).reduce((sum, row) => sum
        + row.chance * expectedAttack(damage, row.value, target.ac, 0, { critical: action.critical || 20, resistance }), 0)
        * (target.vulnerabilities?.includes(group.damageType) ? 2 : 1);
    }
    value *= action.strikes || 1;
  }
  if (key.length <= 8192) {
    if (means.size >= 512) means.delete(means.keys().next().value);
    means.set(key, value);
  }
  return value;
}

export function areaPolicy(roster, defenses, rounding) {
  const amount = (action, target) => meanDamage(action, defenses(target), rounding);
  const value = (source, action, targets) => targets.reduce((sum, target) => {
    const damage = amount(action, target);
    return sum + (source.side === target.side ? -damage : Math.min(damage, target.hp + (target.tempHP || 0)));
  }, 0);
  function select(source, action) {
    const groups = action.targetGroups || [action.targetIds];
    let best = { targets: [], value: 0, choice: null, friendly: Infinity };
    for (const [choice, ids] of groups.entries()) {
      const targets = roster.filter(target => target.hp > 0 && ids.includes(target.id));
      if (!targets.some(target => target.side !== source.side) || targets.some(target => !canAffect(source, target, action))) continue;
      const score = value(source, action, targets);
      const friendly = targets.filter(target => target.side === source.side).reduce((sum, target) => sum + amount(action, target), 0);
      if (score > 0 && (score > best.value + 1e-10 || Math.abs(score - best.value) <= 1e-10 && friendly < best.friendly)) {
        best = { targets, value: score, choice, friendly };
      }
    }
    return best;
  }
  const score = (source, actions, targets) => actions.reduce((sum, action) => sum + value(source, action, targets(source, action)), 0);
  return { select, score };
}
