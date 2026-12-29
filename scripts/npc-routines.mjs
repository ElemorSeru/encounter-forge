import { expectedAttack, expectedSave, averageDamage, parseDamage } from "./probability.mjs";
import { budgetRoutines } from "./routine-budget.js";
import { reactionRoutines } from "./reaction-routines.mjs";
import { turnHealing } from "./healing-traits.mjs";
import { spellDamageParts, spellAttackCount } from "./spell-damage.js";
import { validateSaveRounding } from "./damage-parts.mjs";
import { saveFailureFromDistribution } from "./save-distribution.js";
import { spellAreaTarget } from "./spell-area.js";
import { expectedSaveDamage } from "./save-damage.mjs";
import { dcStatOf, saveDC } from "./cr-engine.js";
import { playedShift, shiftValues } from "./solo-boss.js";

// fear needs sight lines the simulation doesn't track
export function asControl(creature, action) {
  if (!creature.boss || creature.boss.controlId !== action.id || action.control || !action.effect?.condition
    || !["blinded", "poisoned", "restrained", "charmed"].includes(action.effect.condition)) return action;
  const { effect, _resolvedDamage, damage_fallback, damage_tiers, ...rest } = action;
  return { ...rest, on_save: "none", control: { conditions: [effect.condition], expires: effect.expires ?? "target-next-end" } };
}

export function npcDirectRoutines(creature, target, { rounds, spellTargets = {}, actionTargets = {}, auraTargets = {}, controlTargets = {},
  reactionTargets = {}, hazardTargets = [], actorId = "npc", legendary = false, saveRounding = "per-type" } = {}) {
  validateSaveRounding(saveRounding);
  if (typeof legendary !== "boolean") throw new Error("Specify legendary coverage as a boolean");
  if (Object.keys(target || {}).some(key => !["ac", "count", "saves", "wounded", "defenses", "actors"].includes(key))) throw new Error("Unsupported target defense or behavior");
  if (target.actors !== undefined && (!Array.isArray(target.actors) || !target.actors.length || target.actors.length > 20
    || target.actors.some(row => !row || typeof row.id !== "string" || !row.id || !["party", "enemy"].includes(row.side))
    || new Set(target.actors.map(row => row.id)).size !== target.actors.length)) throw new Error("Invalid area recipient roster");
  if (!spellTargets || ![Object.prototype, null].includes(Object.getPrototypeOf(spellTargets))) throw new Error("Invalid spell target declarations");
  for (const [name, ids] of Object.entries(spellTargets)) if (typeof ids === "object") {
    const source = [...(creature.spellInfo?.cantrips || []), ...(creature.spellInfo?.leveled || [])].find(row => row.name === name);
    if (!source || !spellAreaTarget(source)) throw new Error(`Spell has no reviewed area: ${name}`);
  }
  if (target?.wounded !== undefined && typeof target.wounded !== "boolean") throw new Error("Specify wounded target state as a boolean");
  if (!Number.isFinite(target?.ac) || !Number.isInteger(target.count) || target.count < 1 || target.count > 10) throw new Error("Specify target AC and a count from 1 to 10");
  if (target.defenses !== undefined && (!Array.isArray(target.defenses) || target.defenses.length !== target.count
    || target.defenses.some(row => !row || !Number.isFinite(row.ac)
      || Object.keys(row).some(key => !["ac", "saves", "saveRolls"].includes(key))))) throw new Error("Invalid individual target defenses");
  const saveDamage = (formula, dc, ability, onSave) => {
    if (!["none", "half", "full"].includes(onSave)) throw new Error("Unsupported save result");
    const rows = target.defenses || [target];
    return rows.reduce((sum, row) => {
      if (!row.saveRolls?.[ability]) {
        if (!Number.isFinite(row.saves?.[ability])) throw new Error(`Missing target ${ability} save`);
        return sum + expectedSave(formula, dc, row.saves[ability], onSave);
      }
      const failed = saveFailureFromDistribution(dc, row.saveRolls[ability]);
      const success = onSave === "none" ? 0 : averageDamage(formula, { half: onSave === "half" });
      return sum + failed * averageDamage(formula) + (1 - failed) * success;
    }, 0) / rows.length;
  };
  const areaIds = (creature.actions || []).filter(action => action.action_type === "save" && action.aoe_targets).map(action => action.id);
  if (!actionTargets || ![Object.prototype, null].includes(Object.getPrototypeOf(actionTargets))
    || Object.entries(actionTargets).some(([id, count]) => !areaIds.includes(id) || !Number.isInteger(count) || count < 1 || count > target.count)) {
    throw new Error("Invalid explicit action target count");
  }
  const defenses = {};
  const conditional = (creature.traits || []).flatMap(trait => {
    const values = trait.effect?.nonmagical_attack_resistance ?? [];
    if (!Array.isArray(values) || values.some(type => typeof type !== "string" || !type || ["healing", "temphp", "maximum"].includes(type))) {
      throw new Error("Unsupported NPC conditional resistance");
    }
    return values;
  });
  defenses.nonmagicalAttackResistances = [...new Set(conditional)];
  const protectedTypes = (creature.traits || []).flatMap(trait => {
    const values = trait.effect?.prevent_zero_hp ?? [];
    if (!Array.isArray(values) || values.some(type => typeof type !== "string" || !type || ["healing", "temphp", "maximum"].includes(type))) {
      throw new Error("Unsupported NPC HP floor");
    }
    return values;
  });
  defenses.preventZeroHP = [...new Set(protectedTypes)];
  for (const key of ["resistances", "immunities", "conditionImmunities", "vulnerabilities"]) {
    if (key === "vulnerabilities" && creature[key] === undefined) continue;
    const values = creature[key] ?? [];
    if (!Array.isArray(values) || values.some(value => typeof value !== "string" || !value)) throw new Error(`Unsupported NPC ${key}`);
    defenses[key] = [...values];
  }
  const stats = creature.stats || {}, mod = key => Math.floor(((stats[key] ?? 10) - 10) / 2);
  const actions = [], auras = [], entries = [], unmodeled = [], ordinary = [], recharging = [], spellRoutines = [], controlOnly = [];
  const areaTargets = new Map(), areaEstimates = [];
  const auraIds = (creature.actions || []).filter(action => action.aura).map(action => action.id);
  if (Object.keys(auraTargets).some(id => !auraIds.includes(id))) throw new Error("Unknown aura access declaration");
  const controlIds = (creature.actions || []).map(action => asControl(creature, action)).filter(action => action.control?.conditions).map(action => action.id);
  if (!controlTargets || ![Object.prototype, null].includes(Object.getPrototypeOf(controlTargets))
    || Object.entries(controlTargets).some(([id, ids]) => !controlIds.includes(id) || !Array.isArray(ids) || !ids.length
      || ids.some(id => typeof id !== "string" || !id) || new Set(ids).size !== ids.length)) throw new Error("Invalid control access declaration");
  const attackTypes = ["mwak", "rwak", "msak", "rsak"];
  const add = (action, extra = {}) => {
    if (action.damageParts) action.damageParts.forEach(part => parseDamage(part.damage));
    else parseDamage(action.damage);
    if (action.woundedDamage) parseDamage(action.woundedDamage);
    const damage = action.woundedDamage && target.wounded !== false ? action.woundedDamage : action.damage;
    let expected;
    if (action.kind === "attack") expected = (target.defenses || [target]).reduce((sum, row) => sum + expectedAttack(damage, action.bonus, row.ac), 0)
      / (target.defenses?.length || 1) * (action.strikes || 1);
    else {
      const save = formula => saveDamage(formula, action.dc, action.save, action.onSave);
      if (action.damageParts) {
        const formulas = action.damageParts.map(part => part.damage);
        expected = saveRounding === "per-type" ? formulas.reduce((sum, formula) => sum + save(formula), 0)
          : save(formulas.join("+"));
        expected *= action.targets;
      } else expected = save(damage) * action.targets;
    }
    if (areaTargets.has(action.id)) {
      const choices = areaTargets.get(action.id).map(recipients => {
        let hostile = 0, friendly = 0;
        for (const recipient of recipients) {
          const amount = expectedSaveDamage(action, recipient, saveRounding);
          if (recipient.side === "enemy") friendly += amount;
          else hostile += amount;
        }
        return { hostile, friendly, priority: hostile - friendly };
      });
      const best = choices.toSorted((a, b) => b.priority - a.priority || a.friendly - b.friendly)[0];
      const { hostile, friendly } = best;
      expected = hostile;
      areaEstimates.push({ id: action.id, hostile, friendly, priority: best.priority, ...(choices.length > 1 ? { choices } : {}) });
    }
    actions.push(action);
    entries.push({ id: action.id, damage: expected, activation: action.activation || "action", ...extra });
  };
  for (const [index, source] of (creature.actions || []).map(action => asControl(creature, action)).entries()) {
    const id = `action-${index}`;
    if (source._fullClone) { unmodeled.push(`${id}: custom clone activity, effects and resources`); continue; }
    if (source.control?.conditions) {
      const rule = source.control;
      if (source.action_type !== "save" || source.on_save !== "none" || source.damage_fallback || source._resolvedDamage || source.damage_tiers
        || source.effect || source.recharge || source.activation_type || !Array.isArray(rule.conditions) || !rule.conditions.length
        || rule.conditions.some(name => !["blinded", "poisoned", "restrained", "charmed"].includes(name)) || new Set(rule.conditions).size !== rule.conditions.length
        || !["source-next-start", "target-next-end"].includes(rule.expires)
        || Object.keys(rule).some(key => !["conditions", "expires"].includes(key))) throw new Error("Unsupported area control definition");
      if (!Object.hasOwn(controlTargets, source.id)) { unmodeled.push(`${id}: control access must name every affected creature`); continue; }
      add({ id, kind: "save", damage: "0", dc: saveDC(creature.profBonus ?? stats.prof, stats, dcStatOf(source)),
        save: source.save_stat, onSave: "none", conditions: [...rule.conditions], targetIds: [...controlTargets[source.id]],
        targets: controlTargets[source.id].length, ...(rule.expires === "source-next-start" ? { duration: 1 } : {}) });
      ordinary.push(id);
      controlOnly.push(id);
      unmodeled.push(`${id}: declared area access doesn't verify geometry, movement or sight-dependent action completeness`);
      continue;
    }
    if (source.aura) {
      const rule = source.aura;
      if (source.activation_type !== "special" || source.action_type !== "save" || source.save_stat !== "con" || source.on_save !== "none"
        || source._resolvedDamage || source.damage_fallback || source.effect || rule.condition !== "poisoned" || rule.trigger !== "target-turn-start"
        || rule.expires !== "target-next-start" || rule.success_immunity_hours !== 24
        || Object.keys(rule).some(key => !["condition", "trigger", "expires", "success_immunity_hours"].includes(key))) throw new Error("Unsupported aura definition");
      if (!Object.hasOwn(auraTargets, source.id)) { unmodeled.push(`${id}: aura access must be declared for each target turn`); continue; }
      auras.push({ id: source.id, condition: rule.condition, save: source.save_stat,
        dc: saveDC(creature.profBonus ?? stats.prof, stats, dcStatOf(source)),
        successImmunity: true, targets: structuredClone(auraTargets[source.id]) });
      unmodeled.push(`${id}: declared aura access doesn't verify geometry or tactical movement`);
      continue;
    }
    if (!source._resolvedDamage || ![...attackTypes, "save"].includes(source.action_type)) { unmodeled.push(`${id}: non-damage or unsupported action`); continue; }
    const attack = attackTypes.includes(source.action_type), ability = source.attack_ability || (source.uses_dex || ["rwak", "rsak"].includes(source.action_type) ? "dex" : "str");
    if (ability === "spellcasting") throw new Error("Resolve the action's casting ability explicitly");
    const bonus = source.add_modifier === false || !attack ? 0 : mod(ability);
    const damage = `${source._resolvedDamage[0]}${bonus ? `${bonus > 0 ? "+" : ""}${bonus}` : ""}`;
    const recharge = source.recharge ? { "5-6": 5, "5": 5, "6": 6 }[source.recharge] : null;
    if (source.recharge && !recharge) throw new Error(`Unknown recharge ${source.recharge}`);
    const action = { id, kind: attack ? "attack" : "save", damage, damageType: source._resolvedDamage[1],
      ...(attack ? { attackType: source.action_type.startsWith("m") ? "melee" : "ranged", bonus: (creature.profBonus ?? stats.prof ?? 0) + mod(ability) - (source.hit_penalty ?? 0), magical: ["msak", "rsak"].includes(source.action_type) }
        : { dc: saveDC(creature.profBonus ?? stats.prof, stats, dcStatOf(source)),
          save: source.effect?.save_stat || source.save_stat || "wis", onSave: source.on_save || "half", targets: actionTargets[source.id] ?? Math.min(source.aoe_targets || 1, target.count) }),
      ...(recharge ? { recharge } : {}) };
    const rider = source.effect;
    if (attack && rider?.save_on_hit && ["stunned", "incapacitated", "poisoned", "restrained", "blinded"].includes(rider.condition)
      && ["target-next-start", "target-next-end"].includes(rider.expires)) {
      action.onHit = { save: rider.save_stat,
        dc: saveDC(creature.profBonus ?? stats.prof, stats, dcStatOf(source)),
        conditions: [rider.condition], expires: rider.expires };
    }
    if (attack && creature.boss?.attackIds.includes(source.id)) action.strikes = creature.boss.attacks;
    add(action, recharge ? { recharge: (7 - recharge) / 6 } : {});
    (recharge ? recharging : ordinary).push(id);
    if (source.description || source.effect) unmodeled.push(`${id}: descriptive riders and effects require review`);
  }
  for (const [index, source] of [...(creature.spellInfo?.cantrips || []), ...(creature.spellInfo?.leveled || [])].entries()) {
    const id = `spell-${index}`, fallback = source.fallback || {}, activation = fallback.activation_type || "action";
    if (source._fullClone) { unmodeled.push(`${id}: custom spell clone`); continue; }
    if (source.name === "shield") {
      if (source.cantrip !== false || source.level !== 1 || activation !== "reaction" || fallback.type !== "util"
        || fallback.rules !== "2024" || fallback.concentration !== false || fallback.duration?.value !== "1" || fallback.duration.units !== "round"
        || fallback.description !== "You gain +5 to AC, including against the triggering attack, until the start of your next turn. Also blocks magic missile."
        || Object.keys(fallback).some(key => !["type", "activation_type", "description", "concentration", "duration", "rules"].includes(key))
        || Object.keys(fallback.duration).some(key => !["value", "units"].includes(key))
        || ["uses", "recharge", "effect", "_resolvedDamage", "_resolvedDamageParts"].some(key => source[key] !== undefined)
        || [...(creature.spellInfo.cantrips || []), ...(creature.spellInfo.leveled || [])].filter(spell => spell.name === "shield").length !== 1) {
        unmodeled.push(`${id}: ${source.name} has no supported direct damage`);
        continue;
      }
      actions.push({ id, kind: "buff", activation: "reaction", self: true, trigger: "hit", effect: { acBonus: 5 },
        duration: 1, uses: 1, spell: { level: 1, slot: false } });
      unmodeled.push(`${id}: Shield covers preventable attack hits. Magic Missile, components and native AC/expiry remain outside this adapter`);
      continue;
    }
    const parts = spellDamageParts(source), resolved = parts[0];
    const strikes = spellAttackCount(source, creature);
    if (!resolved || parts.every(part => part[0] === "0") || !["attack", "save"].includes(fallback.type)) {
      unmodeled.push(`${id}: ${source.name} has no supported direct damage`); continue;
    }
    if (!["action", "bonus"].includes(activation)) { unmodeled.push(`${id}: ${activation} trigger or casting time`); continue; }
    const declared = spellTargets[source.name] ?? 1, ids = Array.isArray(declared) ? declared : null;
    const grouped = !ids && declared && typeof declared === "object";
    let groups = grouped ? declared.choices : ids ? [ids] : null;
    if (grouped && (Object.getPrototypeOf(declared) !== Object.prototype || Object.keys(declared).some(key => key !== "choices")
      || !Array.isArray(groups) || !groups.length || groups.length > 32)) throw new Error(`Invalid spell choices: ${source.name}`);
    if (groups && (!spellAreaTarget(source) || activation !== "action" || groups.some(group => !Array.isArray(group) || group.length > 20
      || new Set(group).size !== group.length || group.some(id => !target.actors?.some(row => row.id === id))))) throw new Error(`Invalid spell recipients: ${source.name}`);
    if (groups && new Set(groups.map(group => JSON.stringify([...group].sort()))).size !== groups.length) throw new Error(`Duplicate spell choices: ${source.name}`);
    if (groups) groups = groups.filter(group => group.length);
    if (groups && !groups.length) { unmodeled.push(`${id}: ${source.name} has no recipients in the declared area`); continue; }
    const count = groups ? Math.max(...groups.map(group => group.length)) : declared;
    if (!Number.isInteger(count) || count < 1 || count > (groups ? 20 : target.count) || (fallback.type === "attack" && count !== 1)) throw new Error(`Invalid explicit spell target count: ${source.name}`);
    if (fallback.wounded_damage && (fallback.type !== "save" || count !== 1)) throw new Error("Conditional damage requires one save target");
    const bonus = fallback.add_modifier ? mod(creature.spellInfo.castingStat) : 0;
    const action = { id, kind: fallback.type, activation, damage: `${resolved[0]}${bonus ? `${bonus > 0 ? "+" : ""}${bonus}` : ""}`,
      damageType: resolved[1], spell: { level: source.cantrip ? 0 : Math.min(Math.max(source.level ?? source.tier_min ?? 1, 1), 9), slot: false },
      ...(fallback.wounded_damage ? { woundedDamage: (source._resolvedWoundedDamage || fallback.wounded_damage)[0] } : {}),
      ...(source.cantrip ? {} : { uses: 1 }),
      ...(fallback.type === "attack" ? { attackType: fallback.melee ? "melee" : "ranged", bonus: creature.spellInfo.spellBonus,
        ...(fallback.attacks !== undefined ? { strikes } : {}) }
        : { dc: creature.spellInfo.spellDC, save: fallback.save_stat || "wis", onSave: fallback.on_save || (source.cantrip ? "none" : "half"), targets: count }) };
    if (fallback.damage_parts) {
      delete action.damage; delete action.damageType;
      action.damageParts = parts.map(([damage, damageType]) => ({ damage, damageType }));
    }
    if (groups) {
      action.area = true;
      if (grouped) action.targetGroups = groups.map(group => [...group]);
      else action.targetIds = [...ids];
      areaTargets.set(id, groups.map(group => group.map(id => target.actors.find(row => row.id === id))));
    }
    add(action, source.cantrip ? {} : { uses: 1 });
    if (activation === "action") spellRoutines.push([id]);
    unmodeled.push(`${id}: ${source.name} full spell semantics and geometry remain unverified`);
  }
  const bundles = [];
  for (let mask = 0; mask < 2 ** recharging.length; mask++) {
    const bundle = [...ordinary, ...recharging.filter((_id, index) => mask & (1 << index))];
    if (bundle.length) bundles.push(bundle);
  }
  let bossTurns = null, bossSignature = null, fracture = null;
  const mindFracture = () => ({ id: "mind-fracture", kind: "save", damage: "0", damageType: "psychic", dc: saveDC(creature.profBonus ?? stats.prof, stats, ["int", "wis", "cha"]),
    save: "int", onSave: "none", condition: "stunned", targets: 1, afterShift: true });
  if (creature.boss) {
    const played = sourceId => {
      const index = (creature.actions || []).findIndex(action => action.id === sourceId);
      return index >= 0 && entries.some(entry => entry.id === `action-${index}`) ? `action-${index}` : null;
    };
    const [primary, second] = creature.boss.attackIds.map(played);
    const control = creature.boss.controlId ? played(creature.boss.controlId) : null, signature = played(creature.boss.signatureId);
    bossSignature = signature;
    bossTurns = [primary && [primary], second && [second], signature && [signature]].filter(Boolean);
    if (primary && control && creature.boss.attacks > 1) {
      const swap = { ...structuredClone(actions.find(action => action.id === primary)), id: `${primary}-swap`, strikes: creature.boss.attacks - 1 };
      add(swap);
      bossTurns.push([swap.id, control]);
    } else if (control) bossTurns.push([control]);
    if (creature.boss.shift?.key === "mindFracture" && creature.boss.kit?.leader && primary) {
      fracture = { ...mindFracture(), activation: "action" };
      add(fracture);
      const swap = { ...structuredClone(actions.find(action => action.id === primary)), id: `${primary}-fracture`, strikes: Math.max(1, creature.boss.attacks - 1) };
      add(swap);
      bossTurns.push([swap.id, fracture.id]);
    }
  }
  const routines = [...(bossTurns ?? bundles), ...spellRoutines];
  const budget = budgetRoutines({ actions: entries, routines, rounds });
  const reactions = reactionRoutines(creature, actorId, reactionTargets);
  actions.push(...reactions.actions); unmodeled.push(...reactions.unmodeled);
  const legendaryEntries = [];
  const attackDamage = action => (target.defenses || [target]).reduce((sum, row) => sum + expectedAttack(action.damage, action.bonus, row.ac), 0)
    / (target.defenses?.length || 1) * (action.strikes || 1);
  if (legendary) for (const [index, trait] of (creature.traits || []).entries()) {
    if (trait._fullClone || trait.legendary_type !== "action") continue;
    if (["control", "area", "advance"].includes(trait.boss_option)) {
      const id = `legendary-${index}`;
      let action = null, damage = 0;
      if (trait.boss_option === "control") {
        const at = (creature.actions || []).findIndex(row => row.id === creature.boss?.controlId), played = actions.find(row => row.id === `action-${at}`);
        if (played?.conditions?.length) action = { ...structuredClone(played), id, activation: "legendary", cost: 1, once: true };
        else unmodeled.push(`${id}: its control's condition isn't played`);
      } else if (trait.boss_option === "area" && trait._resolvedDamage) {
        parseDamage(trait._resolvedDamage[0]);
        const dc = saveDC(creature.profBonus ?? stats.prof, stats, dcStatOf(trait)), targets = Math.min(2, target.count);
        action = { id, activation: "legendary", kind: "save", cost: 1, once: true, damage: trait._resolvedDamage[0], damageType: trait._resolvedDamage[1],
          dc, save: trait.save_stat || "dex", onSave: trait.on_save || "half", targets };
        damage = saveDamage(action.damage, dc, action.save, action.onSave) * targets;
        unmodeled.push(`${id}: the push isn't played`);
      }
      if (!action) continue;
      actions.push(action);
      legendaryEntries.push({ id, cost: 1, damage, once: true });
      continue;
    }
    if (trait.id !== "legendary_mind_shatter") {
      const id = `legendary-${index}`, formula = attackTypes.includes(trait.action_type) ? trait._resolvedDamage || trait.damage_fallback : null;
      let action = null;
      if (formula && formula[0] !== "0") {
        const ability = trait.attack_ability || (trait.uses_dex || ["rwak", "rsak"].includes(trait.action_type) ? "dex" : "str");
        if (ability === "spellcasting") throw new Error("Resolve the action's casting ability explicitly");
        const bonus = trait.add_modifier === false ? 0 : mod(ability);
        parseDamage(formula[0]);
        action = { id, activation: "legendary", kind: "attack", cost: Math.max(1, Math.ceil(trait.legendary_cost ?? 1)),
          damage: `${formula[0]}${bonus ? `${bonus > 0 ? "+" : ""}${bonus}` : ""}`, damageType: formula[1],
          attackType: trait.action_type.startsWith("m") ? "melee" : "ranged",
          bonus: (creature.profBonus ?? stats.prof ?? 0) + mod(ability) - (trait.hit_penalty ?? 0), magical: ["msak", "rsak"].includes(trait.action_type),
          ...(trait.legendary_once ? { once: true } : {}) };
      } else if (trait.legendary_attack_cost) {
        const best = actions.filter(row => row.kind === "attack" && ordinary.includes(row.id)).toSorted((a, b) => attackDamage(b) - attackDamage(a))[0];
        if (best) action = { ...structuredClone(best), id, activation: "legendary", cost: Math.max(1, Math.ceil(trait.legendary_attack_cost)) };
      }
      if (!action) continue;
      actions.push(action);
      legendaryEntries.push({ id, cost: action.cost, damage: attackDamage(action), ...(action.once ? { once: true } : {}) });
      unmodeled.push(`${id}: reach, range and anything past the attack's damage aren't played`);
      continue;
    }
    const control = trait.control, damage = trait._resolvedDamage || trait.damage_fallback;
    if (trait.action_type !== "save" || trait.save_stat !== "int" || trait.on_save !== "none" || trait.legendary_cost !== 2
      || control?.condition !== "stunned" || control.expires !== "target-next-end" || trait.range !== 60 || !damage || damage[1] !== "psychic"
      || trait.recharge || trait.effect || trait.uses || trait.aoe_targets || trait.activation_type
      || Object.keys(control).some(key => !["condition", "expires"].includes(key))) throw new Error("Unsupported legendary control definition");
    parseDamage(damage[0]);
    const dc = saveDC(creature.profBonus ?? stats.prof, stats, dcStatOf(trait));
    const action = { id: `legendary-${index}`, activation: "legendary", kind: "save", cost: trait.legendary_cost,
      damage: damage[0], damageType: damage[1], dc, save: "int", onSave: "none", condition: "stunned", targets: 1 };
    actions.push(action);
    legendaryEntries.push({ id: action.id, cost: action.cost, damage: saveDamage(action.damage, dc, "int", "none") });
    unmodeled.push(`${action.id}: range and sight require declared open access. Control cost isn't part of the primary-damage budget`);
  }
  if (legendary && creature.boss?.shift?.key === "mindFracture" && !creature.boss.kit?.leader) {
    fracture = { ...mindFracture(), activation: "legendary", cost: 1, once: true };
    actions.push(fracture);
    legendaryEntries.push({ id: fracture.id, cost: 1, damage: 0, once: true });
  }
  const lairs = [];
  if (legendary) for (const [index, trait] of (creature.traits || []).entries()) {
    if (trait._fullClone || trait.legendary_type !== "lair") continue;
    const id = `lair-${index}`, damage = trait._resolvedDamage || trait.damage_fallback;
    if (trait.action_type !== "save" || !damage || damage[0] === "0") { unmodeled.push(`${id}: ${trait.name} deals no damage and isn't played`); continue; }
    parseDamage(damage[0]);
    lairs.push({ id, kind: "save", activation: "lair", damage: damage[0], damageType: damage[1], dc: saveDC(creature.profBonus ?? stats.prof, stats, dcStatOf(trait)),
      save: trait.save_stat || "dex", onSave: trait.on_save || "half", targets: Math.min(trait.aoe_targets || 1, target.count) });
    unmodeled.push(`${id}: declared reach doesn't check the lair's area`);
  }
  actions.push(...lairs);
  const byDamage = new Map(entries.map(entry => [entry.id, entry.damage]));
  const byPriority = new Map(byDamage);
  for (const entry of areaEstimates) byPriority.set(entry.id, entry.priority);
  if (areaEstimates.length) unmodeled.push("Area choices re-evaluate living recipients and typed defenses. The budget excludes collateral costs. Movement, conditional roll modifiers, reactive resources and future turns remain outside the choice estimate");
  const fallbacks = (bossTurns ?? bundles).map(bundle => bundle.filter(id => !controlOnly.includes(id)))
    .filter(bundle => bundle.length && !routines.some(row => row.length === bundle.length && row.every((id, i) => id === bundle[i])));
  const priority = [...routines, ...fallbacks].toSorted((a, b) => b.reduce((sum, id) => sum + byPriority.get(id), 0) - a.reduce((sum, id) => sum + byPriority.get(id), 0));
  if (creature.traits?.length) unmodeled.push("Unreviewed traits, defenses and support remain outside this adapter. Legendary actions require explicit opt-in and a supported control definition");
  const regeneration = turnHealing(creature), shift = playedShift(creature.boss?.shift, creature);
  if (shift?.kind === "wrath") unmodeled.push("Wrath's flight isn't played, only its recharge");
  if (shift?.kind === "mindFracture" && fracture) Object.assign(shift, creature.boss.kit?.leader ? { option: fracture.id } : {}, shift.at.length > 1 ? { widen: fracture.id } : {});
  if (["hellfire", "surge"].includes(shift?.kind)) {
    const { damage, type } = shiftValues(creature.boss.shift, creature);
    actions.push({ id: "hazard", kind: "hazard", activation: "hazard", damage: String(damage), damageType: type, afterShift: true, reach: [...hazardTargets] });
    shift.hazard = "hazard";
  }
  return { budget, entries, routines, legendaryEntries, unmodeled, saveRounding, fullTurnValidated: false,
    ...(areaEstimates.length ? { areaEstimates } : {}),
    ...(actions.some(action => action.woundedDamage) ? { conditionalAssumption: target.wounded === false ? "healthy" : "wounded" } : {}),
    combat: { id: actorId, side: "enemy", edition: "2024", hp: stats.hp, ac: stats.ac, initiative: mod("dex"), ...defenses,
      ...(creature.chassisType === "controller" && actions.some(action => action.onHit?.conditions || action.conditions)
        ? { routinePreference: "control" } : {}),
      saves: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(ability => [ability, mod(ability)])),
      actions: actions.toSorted((a, b) => (byPriority.get(b.id) || 0) - (byPriority.get(a.id) || 0)),
      routines: bossSignature ? [[bossSignature], ...priority.filter(row => !(row.length === 1 && row[0] === bossSignature))] : priority,
      ...(legendaryEntries.length ? { legendary: 3 } : {}), ...(auras.length ? { auras } : {}), ...(regeneration.length ? { regeneration } : {}), ...(shift ? { shift } : {}),
      ...(creature.boss?.kit?.lastStand ? { lastStand: true } : {}) },
    scope: "Expected primary damage from emitted synthetic definitions. Greedy combat priority is not the adaptive budget policy. Requires surviving reachable targets throughout." };
}
