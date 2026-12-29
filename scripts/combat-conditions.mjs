import { parseDamage } from "./probability.mjs";

function hasDamage(action) {
  const formulas = action.damageParts?.map(part => part.damage) ?? [action.damage || "0"];
  if (action.woundedDamage) formulas.push(action.woundedDamage);
  return formulas.some(formula => {
    const { flat, dice } = parseDamage(formula);
    return flat + dice.reduce((sum, die) => sum + die.sides, 0) + (action.firstDamageBonus || 0) > 0;
  });
}

export function conditionImmune(actor, name) {
  return !!actor.conditionImmunities?.includes(name)
    || (!!actor.rage?.mindless && !!actor.rageState && ["charmed", "frightened"].includes(name));
}

export function canAffect(source, target, action) {
  if (!source.conditions.some(effect => effect.name === "charmed" && effect.source === target.id)) return true;
  if (action.kind === "attack" || action.kind === "mark") return false;
  return action.kind !== "save" || (!action.spell && !action.magical && !hasDamage(action));
}

export function frightened(actor) {
  return actor.conditions.some(effect => effect.name === "frightened" && actor.fearContext.lineOfSight.includes(effect.source));
}

export function needsConditionSave(target, action) {
  const applied = action.conditions ?? (action.condition ? [action.condition] : []);
  return hasDamage(action) || !applied.length || applied.some(name => !conditionImmune(target, name));
}
