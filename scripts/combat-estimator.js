import { loadJson } from "./utils.js";
import { getCRTier, dcStatOf, saveDC } from "./cr-engine.js";
import { budgetRoutines } from "./routine-budget.js";
import { encounterCalibration } from "./encounter-calibration.js";
import { budgetLegendary } from "./legendary-budget.js";
import { expectedDefenseDamage, damageMoments } from "./defense-damage.js";
import { spellDamageParts, spellAttackCount } from "./spell-damage.js";
import { HIT_BACK, HIT_BACK_CHANCE, SPITE_REBOUND } from "./reaction-routines.mjs";

export const HIT_CHANCE = 0.65;
export const SAVE_HIT_CHANCE = 0.5;
export const RECHARGE_MULTIPLIERS = { "5-6": 0.4, "5": 0.5, "6": 0.35 };
const SAVE_SUCCESS_SHARE = 0.5;
const ON_SAVE_SHARES = { none: 0, half: 0.5, full: 1 };
const ATTACK_ACTIONS = new Set(["mwak", "rwak", "msak", "rsak"]);

const PARTY_HP_BASE = 10;
const PARTY_HP_PER_LEVEL = 6.5;

export const DEFAULT_DIFFICULTY_TARGETS = {
  easy: { roundsToDefeat: 2, roundsToThreaten: 6 },
  medium: { roundsToDefeat: 3, roundsToThreaten: 5.4 },
  hard: { roundsToDefeat: 4, roundsToThreaten: 4.4 },
  deadly: { roundsToDefeat: 5, roundsToThreaten: 3.5 }
};

const INTENSITY_STEP = 0.12;
export const DEFAULT_ROUNDS = 3;
export const MAX_ROUNDS = 10;
export const DANGER_SHARES = { easy: 0.15, medium: 0.4, hard: 0.65, deadly: 1 };
// hard floor: keep generation stable at extreme party configs
export const MIN_ENEMY_HP = 5;
export const MIN_ENEMY_DPR = 1;

export const intensityFactor = offset => 1 + Math.min(3, Math.max(-3, Math.round(Number(offset) || 0))) * INTENSITY_STEP;

export function difficultyShare(difficulty, intensity = 0) {
  return (DANGER_SHARES[difficulty] ?? DANGER_SHARES.medium) * intensityFactor(intensity);
}

let _classDPR = null;
let _crBaseline = null;

async function loadClassDPR() {
  if (!_classDPR) _classDPR = await loadJson("balance/class-dpr.json");
  return _classDPR;
}

export async function loadCRBaseline() {
  if (!_crBaseline) _crBaseline = await loadJson("balance/cr-baseline.json");
  return _crBaseline;
}

function clampLevel(level) {
  return Math.min(Math.max(Math.floor(level) || 1, 1), 20);
}

export function diceAverage(formula) {
  if (typeof formula === "number") return formula;
  if (!formula) return 0;
  const match = String(formula).match(/^\s*(\d+)d(\d+)\s*([+-]\s*\d+)?/i);
  if (!match) {
    const terms = String(formula).replace(/\s+/g, "").match(/^([+-]?\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)?$/);
    if (terms) return Number(terms[1]) + Number(terms[2] || 0);
    const flat = parseFloat(formula);
    return isNaN(flat) ? 0 : flat;
  }
  const count = Number(match[1]);
  const sides = Number(match[2]);
  const mod = match[3] ? Number(match[3].replace(/\s+/g, "")) : 0;
  return count * (sides + 1) / 2 + mod;
}

function spellDiceCount(tier) {
  if (tier <= 1) return 1;
  if (tier <= 3) return 2;
  if (tier <= 5) return 3;
  return 4;
}

function attackAbility(action) {
  return action.attack_ability ?? ((action.uses_dex || ["rwak", "rsak"].includes(action.action_type)) ? "dex" : "str");
}

function abilityMod(stats, key) {
  const score = Number(stats?.[key]);
  return Math.floor(((Number.isFinite(score) ? score : 10) - 10) / 2);
}

function bestAbility(stats, keys) {
  return keys.reduce((best, key) => abilityMod(stats, key) > abilityMod(stats, best) ? key : best, keys[0]);
}

export function calibratedDamage(item) {
  for (const activity of Object.values(item?.system?.activities ?? {})) {
    if ((item.type === "weapon") && (activity.type === "attack") && (activity.damage?.includeBase !== false) && item.system?.damage?.base) {
      return { activity, base: true };
    }
    if (activity.damage?.parts?.length) return { activity, base: false };
  }
  return null;
}

function naturalPicksBest() {
  return Number(String(globalThis.game?.system?.version ?? "0").split(".")[0]) >= 5;
}

function cloneAbility(item, activity, stats) {
  const chosen = activity.attack?.ability;
  if (chosen === "none") return null;
  if ((chosen === "spellcasting") || (!chosen && activity.attack?.type?.classification === "spell")) {
    if (stats && ("spellcasting" in stats)) return stats.spellcasting || null;
    return bestAbility(stats, ["int", "wis", "cha"]);
  }
  if (chosen) return chosen;
  const properties = new Set(item.system?.properties ?? []);
  const natural = item.system?.type?.value === "natural";
  if ((item.type === "weapon") && (properties.has("fin") || (natural && naturalPicksBest()))) return bestAbility(stats, ["str", "dex"]);
  return activity.attack?.type?.value === "ranged" ? "dex" : "str";
}

function magicalBonus(item) {
  const system = item.system ?? {};
  const usable = new Set(system.properties ?? []).has("mgc") && (system.attuned || (system.attunement !== "required"));
  const value = Number(system.magicalBonus);
  return usable && Number.isFinite(value) ? value : 0;
}

function rollValue(term, mod, stats) {
  if (term === "@mod") return mod;
  if ((term === "@prof") || (term === "@attributes.prof")) return Number(stats?.prof) || 0;
  const ability = /^@abilities\.(\w+)\.(mod|value)$/.exec(term);
  if (!ability) return 0;
  return ability[2] === "mod" ? abilityMod(stats, ability[1]) : (Number(stats?.[ability[1]]) || 10);
}

function partAverage(part, mod, stats) {
  const dice = part?.number && part?.denomination ? `${part.number}d${part.denomination}` : "";
  const formula = part?.custom?.enabled ? part.custom.formula : [dice, part?.bonus].filter(Boolean).join(" + ");
  let total = 0;
  for (const [, sign, term] of String(formula ?? "").matchAll(/([+-]?)\s*(\d+d\d+|\d+(?:\.\d+)?|@[\w.]+)/gi)) {
    const value = term.startsWith("@") ? rollValue(term, mod, stats) : diceAverage(term);
    total += sign === "-" ? -value : value;
  }
  return total;
}

export function fixedDamage(action, stats) {
  const found = action?._fullClone ? calibratedDamage(action._fullClone) : null;
  if (!found) {
    if (!ATTACK_ACTIONS.has(action?.action_type) || (action.add_modifier === false)) return 0;
    return abilityMod(stats, attackAbility(action));
  }
  const { activity, base } = found;
  const item = action._fullClone;
  const ability = activity.type === "attack" ? cloneAbility(item, activity, stats) : null;
  const mod = ability ? abilityMod(stats, ability) : 0;
  const bonus = (activity.type === "attack" ? mod : 0) + (base ? magicalBonus(item) : 0);
  const parts = activity.damage?.parts ?? [];
  return bonus + (base ? parts : parts.slice(1)).reduce((sum, part) => sum + partAverage(part, mod, stats), 0);
}

function saveSuccessShare(action) {
  const item = action?._fullClone;
  const activity = item ? calibratedDamage(item)?.activity : null;
  if (activity?.type !== "save") return ON_SAVE_SHARES[action?.on_save] ?? SAVE_SUCCESS_SHARE;
  // older dnd5e items leave onSave blank and cantrips default to none
  const onSave = activity.damage?.onSave || (((item.type === "spell") && (item.system?.level === 0)) ? "none" : "half");
  return ON_SAVE_SHARES[onSave] ?? SAVE_SUCCESS_SHARE;
}

function rollsSave(action) {
  const type = action?._fullClone ? calibratedDamage(action._fullClone)?.activity?.type : null;
  return type === "save" || type === "attack" ? type === "save" : action.action_type === "save";
}

export function damageShare(action, context = null) {
  const chance = rollsSave(action)
    ? SAVE_HIT_CHANCE + (1 - SAVE_HIT_CHANCE) * saveSuccessShare(action)
    : HIT_CHANCE;
  let recharge = RECHARGE_MULTIPLIERS[action.recharge] ?? 1;
  let targets = action.aoe_targets ?? 1;
  if (context) {
    const threshold = { "5-6": 5, "5": 5, "6": 6 }[action.recharge];
    const rounds = Math.max(1, context.rounds);
    if (threshold) recharge = (1 + (rounds - 1) * (7 - threshold) / 6) / rounds;
    targets = Math.min(targets, context.targets);
  }
  return chance * recharge * targets;
}

function damageAverage(formula, bonus, half = false) {
  const average = diceAverage(formula) + bonus;
  const match = String(formula).trim().match(/^(\d+)d(\d+)\s*([+-]\s*\d+)?$/i);
  if (!match) return half ? Math.floor(Math.max(0, average) / 2) : Math.max(0, average);
  const count = Number(match[1]), sides = Number(match[2]);
  const offset = bonus + (match[3] ? Number(match[3].replace(/\s+/g, "")) : 0);
  if (count + offset >= 0) {
    const odd = (1 - (sides % 2 ? -1 / sides : 0) ** count * (offset % 2 ? -1 : 1)) / 2;
    return half ? average / 2 - odd / 2 : average;
  }
  if (count * sides + offset <= 0) return 0;
  let chances = [1];
  for (let die = 0; die < count; die++) {
    const next = Array(chances.length + sides).fill(0);
    for (let sum = 0; sum < chances.length; sum++) {
      for (let face = 1; face <= sides; face++) next[sum + face] += chances[sum] / sides;
    }
    chances = next;
  }
  return chances.reduce((total, chance, sum) => {
    const damage = Math.max(0, sum + offset);
    return total + chance * (half ? Math.floor(damage / 2) : damage);
  }, 0);
}

export function expectedActionDPR(action, stats, formula = action?._resolvedDamage?.[0], context = null) {
  if (!formula) return 0;
  const bonus = fixedDamage(action, stats);
  if (context?.defenses && !action._fullClone) {
    if (context.targets !== context.defenses.length) throw new Error("Target count doesn't match declared defenses");
    const save = rollsSave(action);
    const damage = expectedDefenseDamage(formula, { bonus, defenses: context.defenses,
      ...(save ? { dc: saveDC(stats?.prof, stats, dcStatOf(action)), save: action.effect?.save_stat || action.save_stat || "wis",
        onSave: action.on_save || "half", targets: Math.min(action.aoe_targets ?? 1, context.targets) }
        : { attackBonus: (Number(stats?.prof) || 0) + abilityMod(stats, attackAbility(action)) - (action.hit_penalty ?? 0) }) });
    const threshold = { "5-6": 5, "5": 5, "6": 6 }[action.recharge];
    const rounds = Math.max(1, context.rounds);
    return damage * (threshold ? (1 + (rounds - 1) * (7 - threshold) / 6) / rounds : 1);
  }
  const damage = context ? damageAverage(formula, bonus) : Math.max(0, diceAverage(formula) + bonus);
  const share = damageShare(action, context);
  if (context && !action._fullClone && rollsSave(action) && saveSuccessShare(action) === SAVE_SUCCESS_SHARE) {
    const success = damageAverage(formula, bonus, true);
    const reference = SAVE_HIT_CHANCE + (1 - SAVE_HIT_CHANCE) * SAVE_SUCCESS_SHARE;
    return (damage * SAVE_HIT_CHANCE + success * (1 - SAVE_HIT_CHANCE)) * share / reference;
  }
  return damage * share;
}

function estimateActionDPR(actions, stats, context = null) {
  return (actions || []).reduce((sum, action) => sum + expectedActionDPR(action, stats, undefined, context), 0);
}

const plainAttacks = creature => (creature.actions || []).filter(action => ATTACK_ACTIONS.has(action.action_type) && !action.recharge);

function attackDPR(creature, context = null) {
  const attacks = plainAttacks(creature), stats = creatureStats(creature);
  return attacks.length ? attacks.reduce((sum, action) => sum + expectedActionDPR(action, stats, undefined, context), 0) / attacks.length : 0;
}

export function attackShare(creature) {
  const total = estimateActionDPR(creature.actions, creatureStats(creature));
  if (total > 0) return attackDPR(creature) / total;
  return plainAttacks(creature).length ? 1 / creature.actions.length : 0;
}

function legendaryOptions(creature, context, perAttack) {
  const stats = creatureStats(creature);
  return (creature.traits || []).filter(trait => trait.legendary_type === "action").flatMap(trait => {
    const options = [{ cost: Math.max(1, Math.ceil(trait.legendary_cost ?? 1)),
      damage: expectedActionDPR(trait, stats, (trait._resolvedDamage ?? trait.damage_fallback)?.[0], context), ...(trait.legendary_once ? { once: true } : {}) }];
    if (trait.legendary_attack_cost) options.push({ cost: Math.max(1, Math.ceil(trait.legendary_attack_cost)), damage: perAttack });
    return options;
  });
}

export function legendaryRoundDamage(creature, perAttack = attackDPR(creature)) {
  const options = legendaryOptions(creature, null, perAttack);
  return options.length ? budgetLegendary({ options, turns: 3, rounds: 1, before: 0 }).total : 0;
}

export function actionTotalFor(creature, target, share) {
  let low = 0, high = Math.max(0, target);
  for (let i = 0; i < 40; i++) {
    const middle = (low + high) / 2;
    if (middle + legendaryRoundDamage(creature, middle * share) < target) low = middle;
    else high = middle;
  }
  return high;
}

export function estimateLegendaryBudget(creature, context) {
  const options = legendaryOptions(creature, context, attackDPR(creature, context));
  const turns = Math.max(0, Math.floor(Number(context.turns) || 0));
  const rounds = Math.min(20, Math.max(1, Math.round(Number(context.rounds) || 3)));
  return budgetLegendary({ options, turns, rounds, before: context.legendaryBefore });
}

export function estimateLegendaryDPR(creature, perAttack, context = null) {
  if (!context) return legendaryRoundDamage(creature, perAttack);
  return estimateLegendaryBudget(creature, context).dpr;
}

export function estimateRoutine(creature, context, includeSpells = true) {
  const stats = creatureStats(creature), actions = [], ordinary = [], recharging = [], spells = [], unmodeledSpells = [];
  const rounds = Math.min(20, Math.max(1, Math.round(Number(context.rounds) || 3)));
  for (const [index, action] of (creature.actions || []).entries()) {
    if (!action._resolvedDamage || action.action_type === "util") continue;
    const damage = expectedActionDPR(action, stats, undefined, { ...context, rounds: 1 });
    if (damage <= 0) continue;
    const id = `action-${index}`, threshold = { "5-6": 5, "5": 5, "6": 6 }[action.recharge];
    actions.push({ id, damage, ...(threshold ? { recharge: (7 - threshold) / 6 } : {}) });
    (threshold ? recharging : ordinary).push(id);
  }
  if (includeSpells) for (const [index, spell] of [...(creature.spellInfo?.cantrips || []), ...(creature.spellInfo?.leveled || [])].entries()) {
    const fb = spell.fallback || {}, activation = fb.activation_type || "action";
    const parts = spell._fullClone ? [] : spellDamageParts(spell, { wounded: context.targetWounded !== false });
    const resolved = parts[0];
    if (spell._fullClone || !resolved || !["attack", "save"].includes(fb.type) || !["action", "bonus"].includes(activation)) {
      unmodeledSpells.push(spell.name);
      continue;
    }
    const bonus = fb.type === "attack" && fb.add_modifier ? abilityMod(stats, creature.spellInfo.castingStat) : 0;
    const formula = parts.length > 1 ? parts.map(part => part[0]) : resolved[0];
    const mixed = parts.length > 1 ? damageMoments(formula) : null;
    const mean = mixed ? mixed.mean : damageAverage(resolved[0], bonus);
    const onSave = fb.on_save || (spell.cantrip ? "none" : "half");
    const success = onSave === "none" ? 0 : onSave === "half" ? (mixed ? mixed.half : damageAverage(resolved[0], bonus, true)) : mean;
    if (context.defenses && context.targets !== context.defenses.length) throw new Error("Target count doesn't match declared defenses");
    const damage = context.defenses ? expectedDefenseDamage(formula, { bonus, defenses: context.defenses,
      ...(fb.type === "attack" ? { attackBonus: creature.spellInfo.spellBonus }
        : { dc: creature.spellInfo.spellDC, save: fb.save_stat || "wis", onSave }) })
      : fb.type === "attack" ? mean * HIT_CHANCE : mean * SAVE_HIT_CHANCE + success * (1 - SAVE_HIT_CHANCE);
    if (damage <= 0) continue;
    const id = `spell-${index}`;
    actions.push({ id, damage: damage * spellAttackCount(spell, creature), activation, ...(spell.cantrip ? {} : { uses: 1 }) });
    if (activation === "action") spells.push([id]);
  }
  const dropped = new Set(), damageOf = id => actions.find(action => action.id === id).damage;
  const weakest = ids => [...ids].sort((x, y) => damageOf(x) - damageOf(y));
  const limited = actions.filter(action => action.uses || action.recharge).map(action => action.id);
  for (const id of weakest(limited).slice(0, Math.max(0, limited.length - 8))) dropped.add(id);
  const charged = recharging.filter(id => !dropped.has(id));
  for (const id of weakest(charged).slice(0, Math.max(0, charged.length - 6))) dropped.add(id);
  const keptCharged = recharging.filter(id => !dropped.has(id)).length;
  const casts = spells.map(([id]) => id).filter(id => !dropped.has(id));
  for (const id of weakest(casts).slice(0, Math.max(0, casts.length + 2 ** keptCharged - 65))) dropped.add(id);
  if (dropped.size) {
    const allSpells = [...(creature.spellInfo?.cantrips || []), ...(creature.spellInfo?.leveled || [])];
    for (const id of dropped) {
      const [kind, index] = id.split("-");
      unmodeledSpells.push((kind === "action" ? creature.actions?.[Number(index)] : allSpells[Number(index)])?.name ?? id);
    }
    actions.splice(0, actions.length, ...actions.filter(action => !dropped.has(action.id)));
    recharging.splice(0, recharging.length, ...recharging.filter(id => !dropped.has(id)));
    spells.splice(0, spells.length, ...spells.filter(([id]) => !dropped.has(id)));
  }
  const routines = [...spells];
  for (let mask = 0; mask < 2 ** recharging.length; mask++) {
    const bundle = [...ordinary, ...recharging.filter((_id, index) => mask & (1 << index))];
    if (bundle.length) routines.push(bundle);
  }
  return { ...budgetRoutines({ actions, routines, rounds }), unmodeledSpells };
}

export function estimateSpellDPR(creature, context = null) {
  if (context) return estimateRoutine(creature, context).dpr - estimateRoutine(creature, context, false).dpr;
  if (!creature.spellInfo) return 0;
  const tier = getCRTier(creature.builtCR ?? creature.cr);
  return spellDiceCount(tier) * 5 * HIT_CHANCE * 0.3;
}

export function creatureStats(creature) {
  const stats = creature?.stats ?? {};
  if (("prof" in stats) && ("spellcasting" in stats)) return stats;
  return { ...stats, prof: stats.prof ?? creature?.profBonus, spellcasting: stats.spellcasting ?? (creature?.spellInfo?.castingStat ?? "") };
}

export function reactionDPR(creature) {
  const stats = creatureStats(creature);
  return (creature.traits || []).reduce((sum, trait) => {
    if (trait._fullClone || trait.activation_type !== "reaction") return sum;
    const trigger = HIT_BACK[trait.id];
    const edge = trait.id === "riposte" ? (1 - (1 - HIT_CHANCE) ** 2) / HIT_CHANCE : 1;
    if (trigger) return sum + HIT_BACK_CHANCE[trigger] * edge * expectedActionDPR(trait, stats, (trait._resolvedDamage ?? trait.damage_fallback)?.[0]);
    if (trait.id === "spite_rebound") return sum + HIT_BACK_CHANCE[SPITE_REBOUND.trigger] * diceAverage(SPITE_REBOUND.damage);
    return sum;
  }, 0);
}

export function lairDPR(creature) {
  const stats = creatureStats(creature);
  return (creature.traits || []).reduce((sum, trait) => {
    const formula = (trait._resolvedDamage ?? trait.damage_fallback)?.[0];
    return trait.legendary_type === "lair" && !trait._fullClone && formula && formula !== "0" ? sum + expectedActionDPR(trait, stats, formula) : sum;
  }, 0);
}

export function bossTurnDPR(creature) {
  const boss = creature.boss, stats = creatureStats(creature);
  const byId = id => (creature.actions || []).find(action => action.id === id);
  const attacks = boss.attackIds.map(byId).filter(action => action?._resolvedDamage);
  const perAttack = attacks.length ? attacks.reduce((sum, action) => sum + expectedActionDPR(action, stats), 0) / attacks.length : 0;
  const signature = byId(boss.signatureId);
  const perUse = signature?._resolvedDamage ? expectedActionDPR(signature, stats) / (RECHARGE_MULTIPLIERS[signature.recharge] ?? 1) : 0;
  const length = boss.rounds + 1, uses = signature ? Math.min(length, 1 + (length - 1) / 3) : 0;
  return ((length - uses) * boss.attacks * perAttack + uses * perUse) / length;
}

export function estimateCreatureProfile(creature, context = null) {
  const hp = creature.stats?.hp ?? 0;
  const ac = creature.stats?.ac ?? 0;
  const routine = context ? estimateRoutine(creature, context) : null;
  const actionDPR = routine ? routine.dpr : creature.boss ? bossTurnDPR(creature) : estimateActionDPR(creature.actions, creatureStats(creature), context);
  const legendaryBudget = context && creature.traits?.some(trait => trait.legendary_type === "action")
    ? estimateLegendaryBudget(creature, context) : null;
  const legendaryDPR = legendaryBudget?.dpr ?? (context ? estimateLegendaryDPR(creature, 0, context) : legendaryRoundDamage(creature));
  const spellDPR = context ? 0 : estimateSpellDPR(creature), hitBack = context ? 0 : reactionDPR(creature) + lairDPR(creature);
  return { hp, ac, dpr: actionDPR + legendaryDPR + spellDPR + hitBack,
    ...(routine ? { unmodeledSpells: routine.unmodeledSpells } : {}),
    ...(context?.defenses ? { defenseAssumption: "uniform-surviving-targets" } : {}),
    ...(legendaryBudget ? { legendaryBudget } : {}) };
}

export function getAdjustedDifficultyTargets(offset = 0) {
  if (!offset) return DEFAULT_DIFFICULTY_TARGETS;
  const factor = 1 + offset * INTENSITY_STEP;
  const result = {};
  for (const [diff, targets] of Object.entries(DEFAULT_DIFFICULTY_TARGETS)) {
    result[diff] = {
      roundsToDefeat: targets.roundsToDefeat,
      roundsToThreaten: +(targets.roundsToThreaten / factor).toFixed(2)
    };
  }
  return result;
}

export function requestedRounds(rounds) {
  return Math.min(MAX_ROUNDS, Math.max(1, Math.round(Number(rounds) || DEFAULT_ROUNDS)));
}

export function computeEncounterEnvelope(party, difficulty, count, isSolo = false, intensityOffset = 0, context = null, { rounds, level = 1, players = 4 } = {}) {
  const n = Math.max(count, 1);
  const length = requestedRounds(rounds);
  const share = difficultyShare(difficulty, intensityOffset);
  const fit = encounterCalibration({ level, players, enemies: n, solo: isSolo, rounds: length, difficulty });
  const requestedHP = party.dpr * length * fit.hp;
  const requestedDPR = party.hp * share / length * fit.dpr;
  const perEnemyHP = Math.max(MIN_ENEMY_HP, requestedHP / n);
  const perEnemyDPR = Math.max(MIN_ENEMY_DPR, requestedDPR / n);
  const groupHP = perEnemyHP * n, groupDPR = perEnemyDPR * n;

  return {
    groupHP,
    groupDPR,
    perEnemyHP,
    perEnemyDPR,
    rounds: length,
    fit,
    requestedRounds: length,
    requestedHP,
    requestedDPR,
    feasible: requestedHP >= MIN_ENEMY_HP * n && requestedDPR >= MIN_ENEMY_DPR * n,
    tooLong: length * (groupHP / requestedHP - 1) > 1,
    tooHard: groupDPR > requestedDPR * 1.35
  };
}

export function heldEnemies(party, difficulty, count, { rounds, level = 1, players = 4, intensity = 0 } = {}) {
  const attacks = level >= 11 ? 3 : level >= 5 ? 2 : 1;
  const cap = Math.max(1, Math.min(8, Math.floor(players * requestedRounds(rounds) * attacks * 0.4)));
  let held = 1;
  for (let k = 2; k <= Math.min(count, cap); k++) {
    const envelope = computeEncounterEnvelope(party, difficulty, k, false, intensity, null, { rounds, level, players });
    if (!envelope.tooLong && !envelope.tooHard) held = k;
  }
  return held;
}

export async function nearestCRForStats(hp, dpr) {
  const baseline = await loadCRBaseline();
  let bestCR = "0";
  let bestDist = Infinity;

  for (const [cr, stats] of Object.entries(baseline)) {
    const hpDist = Math.abs(hp - stats.hp) / Math.max(stats.hp, 1);
    const dprDist = Math.abs(dpr - stats.dpr) / Math.max(stats.dpr, 1);
    const dist = hpDist + dprDist;
    if (dist < bestDist) {
      bestDist = dist;
      bestCR = cr;
    }
  }

  return bestCR;
}

export async function estimateGroupFromCreatures(creatures) {
  const group = creatures.reduce((acc, creature) => {
    const profile = estimateCreatureProfile(creature);
    acc.hp += profile.hp;
    acc.dpr += profile.dpr;
    acc.ac += profile.ac;
    return acc;
  }, { hp: 0, ac: 0, dpr: 0 });
  if (creatures.length) group.ac /= creatures.length;
  return group;
}

export async function estimatePartyGeneric(playerCount, playerLevel) {
  const classDPR = await loadClassDPR();
  const level = clampLevel(playerLevel);
  const classes = Object.values(classDPR.classes);
  const avgDPR = classes.reduce((sum, c) => sum + c.levels[level - 1], 0) / classes.length;
  const hpPerCharacter = PARTY_HP_BASE + (level - 1) * PARTY_HP_PER_LEVEL;
  return {
    dpr: avgDPR * playerCount,
    hp: hpPerCharacter * playerCount
  };
}

export function derivePartyFromActors(actors) {
  const levels = actors.map(a => clampLevel(a.system?.details?.level ?? 1));
  const avgLevel = Math.round(levels.reduce((sum, l) => sum + l, 0) / levels.length);
  return { playerCount: actors.length, playerLevel: avgLevel };
}

export async function estimatePartyFromActors(actors) {
  const classDPR = await loadClassDPR();
  const classes = Object.values(classDPR.classes);
  let totalDPR = 0;
  let totalHP = 0;

  for (const actor of actors) {
    const level = clampLevel(actor.system?.details?.level ?? 1);
    totalHP += actor.system?.attributes?.hp?.max ?? (PARTY_HP_BASE + (level - 1) * PARTY_HP_PER_LEVEL);

    const classItems = (actor.items ?? []).filter(i => i.type === "class");
    let dpr = null;
    if (classItems.length) {
      const primary = classItems.reduce((a, b) => (b.system.levels > (a?.system.levels ?? 0) ? b : a), null);
      const identifier = String(primary.system.identifier ?? "").toLowerCase().trim();
      const curve = classDPR.classes[identifier] ?? classDPR.classes[String(primary.name ?? "").toLowerCase().trim()];
      if (curve) dpr = curve.levels[level - 1];
    }
    if (dpr === null) {
      dpr = classes.reduce((sum, c) => sum + c.levels[level - 1], 0) / classes.length;
    }
    totalDPR += dpr;
  }

  return { dpr: totalDPR, hp: totalHP };
}

export function scaleEnvelope(envelope, count, { hp, dpr }) {
  const n = Math.max(count, 1);
  const perEnemyHP = Math.max(MIN_ENEMY_HP, envelope.perEnemyHP * hp), perEnemyDPR = Math.max(MIN_ENEMY_DPR, envelope.perEnemyDPR * dpr);
  return { ...envelope, perEnemyHP, perEnemyDPR, groupHP: perEnemyHP * n, groupDPR: perEnemyDPR * n,
    fit: { hp: envelope.fit.hp * hp, dpr: envelope.fit.dpr * dpr } };
}

export function estimateRounds(party, group, fit = { hp: 1, dpr: 1 }, stretch = 1) {
  const roundsToDefeat = party.dpr > 0 ? group.hp / fit.hp / party.dpr * stretch : Infinity;
  const roundsToThreaten = group.dpr > 0 ? party.hp / (group.dpr / fit.dpr) * stretch : Infinity;
  return {
    roundsToDefeat: Math.max(1, Math.round(roundsToDefeat * 10) / 10),
    roundsToThreaten: Math.max(1, Math.round(roundsToThreaten * 10) / 10)
  };
}

export function plannedRounds(rounds, difficulty, intensity = 0) {
  const length = requestedRounds(rounds);
  return { roundsToDefeat: length, roundsToThreaten: Math.max(1, Math.round(length / difficultyShare(difficulty, intensity) * 10) / 10) };
}

export function estimateOutcome(rounds) {
  const ratio = rounds.roundsToThreaten / rounds.roundsToDefeat;
  if (ratio >= 4) return "easy";
  if (ratio >= 1.8) return "manageable";
  if (ratio >= 1.2) return "risky";
  return "dangerous";
}

export function findCandidates(pool, valueFn, target, tolerance) {
  return pool.filter(item => Math.abs(valueFn(item) - target) <= tolerance);
}

export function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}
