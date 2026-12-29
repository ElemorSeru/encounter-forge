import { combatActivity } from "./activity-combat.mjs";
import { combatCharacter, characterAttacks } from "./party-combat.mjs";
import { averageDamage, attackOdds, saveFailure } from "./probability.mjs";
import { preparedSaveDistribution, saveFailureFromDistribution } from "./save-distribution.js";

function expectedAction(action, enemies) {
  if (action.kind === "heal") return averageDamage(action.damage);
  const groups = new Map();
  for (const part of action.damageParts) {
    const magical = !!action.spell || part.magical === true, key = `${part.damageType}:${magical}`;
    if (!groups.has(key)) groups.set(key, { type: part.damageType, magical, formulas: [] });
    groups.get(key).formulas.push(part.damage);
  }
  const damage = (target, critical = false, half = false) => [...groups.values()].reduce((sum, group) => {
    if (target.immunities?.includes(group.type)) return sum;
    const resistance = target.resistances?.includes(group.type)
      || action.kind === "attack" && !group.magical && target.nonmagicalAttackResistances?.includes(group.type);
    const formula = group.formulas.join("+").replace(/\s+/g, "").replace(/\+-/g, "-");
    return sum + averageDamage(formula, { critical, half, resistance }) * (target.vulnerabilities?.includes(group.type) ? 2 : 1);
  }, 0);
  return enemies.reduce((sum, enemy) => {
    if (action.kind === "attack") return sum + action.bonusOutcomes.reduce((expected, bonus) => {
      const odds = attackOdds(bonus.value, enemy.ac, action.advantage ?? 0, action.critical);
      return expected + bonus.chance * ((odds.hit - odds.critical) * damage(enemy) + odds.critical * damage(enemy, true));
    }, 0);
    const prepared = enemy.preparedSaves?.[action.save];
    const failed = prepared ? saveFailureFromDistribution(action.dc, preparedSaveDistribution(prepared))
      : saveFailure(action.dc, enemy.saves?.[action.save] ?? 0);
    return sum + (failed * damage(enemy) + (1 - failed) * (action.onSave === "none" ? 0 : damage(enemy, false, action.onSave === "half"))) * action.targets;
  }, 0) / enemies.length;
}

export function planCharacter(snapshot, enemies, { edition, areaTargets = 1, healAt = 0.5 } = {}) {
  if (!["2014", "2024"].includes(edition) || !Array.isArray(enemies) || !enemies.length || enemies.length > 10
    || enemies.some(enemy => !Number.isFinite(enemy.ac)) || !Number.isInteger(areaTargets) || areaTargets < 1 || areaTargets > enemies.length
    || !Number.isFinite(healAt) || healAt < 0 || healAt > 1) throw new Error("Invalid character policy context");
  const choices = snapshot.activities.map(activity => ({ activity }));
  for (const [variant, row] of (snapshot.variants || []).entries()) choices.push({ ...row, variant });
  if (choices.length > 512) throw new Error("Character exceeds the activity policy limit");
  const candidates = [], seen = new Set(), attacks = characterAttacks(snapshot);
  const rejected = (snapshot.unread || []).map(row => ({ itemId: row.itemId, activityId: row.activityId, reason: row.reason }));
  for (const { activity, variant, slot } of choices) {
    const selection = { itemId: activity.itemId, activityId: activity.id,
      id: `${activity.itemId}:${activity.id}:${variant ?? "base"}`,
      targets: activity.target?.template?.type ? areaTargets : 1,
      ...(variant === undefined ? {} : { variant }), ...(slot ? { slot } : {}) };
    let compiled;
    try { compiled = combatActivity(snapshot, selection.itemId, selection.activityId, selection); }
    catch (error) { rejected.push({ itemId: selection.itemId, activityId: selection.activityId, variant, reason: error.message }); continue; }
    const signature = JSON.stringify([selection.itemId, selection.activityId, { ...compiled.action, id: null }]);
    if (seen.has(signature)) continue;
    seen.add(signature);
    if (compiled.action.kind === "heal") selection.targetHPFractionAtMost = healAt;
    candidates.push({ selection, action: compiled.action, value: expectedAction(compiled.action, enemies), order: candidates.length });
  }
  const compare = (left, right) => Number(right.heal) - Number(left.heal) || right.value - left.value
    || left.cost - right.cost || left.order - right.order;
  const cost = action => (action.spell?.level ?? 0) + Object.values(action.consumption || {}).reduce((sum, value) => sum + value, 0);
  candidates.sort((a, b) => compare({ ...a, heal: a.action.kind === "heal", cost: cost(a.action) },
    { ...b, heal: b.action.kind === "heal", cost: cost(b.action) }));
  const selections = [], routines = [], ranking = [];
  for (const candidate of candidates) {
    const { action, selection, value, order } = candidate;
    const item = snapshot.items.find(row => row.id === selection.itemId);
    const count = action.activation === "action" && action.kind === "attack" && !action.spell && !item.properties.includes("lod") ? attacks : 1;
    const ids = [];
    for (let index = 0; index < count; index++) {
      const id = `${selection.id}:${index}`;
      selections.push({ ...selection, id }); ids.push(id);
    }
    if (action.activation === "action") for (let length = count; length > 0; length--) {
      routines.push({ ids: ids.slice(0, length), heal: action.kind === "heal", value: value * length, cost: cost(action) * length, order });
    }
    ranking.push({ itemId: selection.itemId, activityId: selection.activityId, variant: selection.variant, value, attacks: count });
  }
  if (!routines.length) throw new Error("Character has no supported main-action routine");
  routines.sort(compare);
  const result = combatCharacter(snapshot, { edition, selections, routines: routines.map(row => row.ids), bonusTiming: "before" });
  result.unmodeled = [...new Set([...result.unmodeled,
    ...rejected.map(row => `${row.itemId}:${row.activityId}: ${row.reason}`),
    ...(snapshot.variantErrors || []).map(row => `${row.itemId}:${row.activityId}: ${row.error}`)])];
  return { ...result, policy: { id: "prepared-primary-1", areaTargets, healAt, ranking, rejected,
    assumptions: ["Spends available resources on stronger supported actions", "Healing at or below the declared threshold takes priority",
      "Repeats one weapon within Extra Attack", "Ranks static targets using per-type rounding and declared access",
      "Complete class, spell and native roll semantics remain unverified"] } };
}
