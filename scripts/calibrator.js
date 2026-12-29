import { loadBaseActions } from "./utils.js";
import { isDamageCantrip } from "./spell-engine.js";
import { spellDamageParts } from "./spell-damage.js";
import { getCRTier, crToNumber } from "./cr-engine.js";
import {
  creatureStats, estimateCreatureProfile, findCandidates, pickRandom,
  expectedActionDPR, damageShare, fixedDamage,
  estimateSpellDPR, attackShare, actionTotalFor, HIT_CHANCE, RECHARGE_MULTIPLIERS, reactionDPR, lairDPR
} from "./combat-estimator.js";
import { HIT_BACK, HIT_BACK_CHANCE } from "./reaction-routines.mjs";
import { planBoss, BOSS_DIFFICULTIES } from "./solo-boss.js";
import { healingHP } from "./healing-traits.mjs";
import { getEnabledCustomEntries, registerCacheInvalidator } from "./custom-content.js";
import { stopsTurns } from "./encounter-kit.js";

const DPR_TOLERANCE = 0.15;

const ACTION_DPR_TOLERANCE = 0.5;
const RANGED_TYPES = ["rwak", "rsak"], ATTACK_ROLLS = ["mwak", "msak", "rwak", "rsak"];

let _actionPool = null;

registerCacheInvalidator(() => { _actionPool = null; });

async function loadActionPool() {
  if (_actionPool) return _actionPool;
  const { actions, complete } = await loadBaseActions();
  const pool = [...actions, ...getEnabledCustomEntries("actions")];
  if (complete) _actionPool = pool;
  return pool;
}

function actionDPR(action, tierKey, stats, context = null) {
  const dmg = action.damage_tiers?.[tierKey] || action._resolvedDamage;
  if (!dmg) return 0;
  return expectedActionDPR(action, stats, dmg[0], context);
}

async function swapActionForDPR(creature, targetDPR, context = null) {
  const pool = await loadActionPool();
  const tier = getCRTier(creature.cr);
  const tierKey = `tier${tier}`;
  const crNum = crToNumber(creature.cr);
  const usedIds = new Set([...creature.actions, ...(creature.closeAction ? [creature.closeAction] : [])].map(a => a.id));

  let replaceIdx = -1;
  let worstDPR = Infinity;
  const special = a => !ATTACK_ROLLS.includes(a.action_type);
  const keepSpecial = creature.actions.filter(special).length === 1;
  creature.actions.forEach((a, idx) => {
    if (a.push || a.action_type === "util" || (keepSpecial && special(a))) return;
    if (a.activation_type && a.activation_type !== "action") return;
    if (context && (!a._resolvedDamage || a.action_type === "util"
      || expectedActionDPR(a, creature.stats, undefined, context) <= 0)) return;
    const d = actionDPR(a, tierKey, creature.stats, context);
    if (d < worstDPR) { worstDPR = d; replaceIdx = idx; }
  });

  if (replaceIdx < 0) return;

  // keep a melee attack when replacing the last one
  const meleeCount = creature.actions.filter(a => a.action_type === "mwak").length;
  const replacingLastMelee = meleeCount === 1 && creature.actions[replaceIdx].action_type === "mwak";
  const ranged = a => RANGED_TYPES.includes(a.action_type);
  const replacingLastRanged = creature.chassisType === "artillery" && ranged(creature.actions[replaceIdx]) && creature.actions.filter(ranged).length === 1;

  const allCandidates = pool.filter(a => {
    if (usedIds.has(a.id) || a.push) return false;
    if (creature.noControl && special(a) && stopsTurns(a)) return false;
    if (creature.attacksOnly && special(a)) return false;
    if (!a.damage_tiers?.[tierKey]) return false;
    if (a.cr_min !== undefined && crNum < a.cr_min) return false;
    if (a.cr_max !== undefined && crNum > a.cr_max) return false;
    if (a.chassis_affinity && !a.chassis_affinity.includes(creature.chassisType) && !a.chassis_affinity.includes("any")) return false;
    if (creature.theme !== "any" && a.tags?.length > 0 && !a.tags.includes(creature.theme) && !a.tags.includes("any")) return false;
    return true;
  });

  const candidates = replacingLastMelee
    ? allCandidates.filter(a => a.action_type === "mwak")
    : replacingLastRanged ? allCandidates.filter(ranged) : allCandidates;

  if (!candidates.length) return;

  const valueFn = a => actionDPR(a, tierKey, creature.stats, context);
  let pool2 = findCandidates(candidates, valueFn, targetDPR, targetDPR * 0.2);

  if (!pool2.length) {
    let bestDiff = Infinity;
    for (const c of candidates) bestDiff = Math.min(bestDiff, Math.abs(valueFn(c) - targetDPR));
    pool2 = candidates.filter(c => Math.abs(valueFn(c) - targetDPR) <= bestDiff + 0.01);
  }

  // prefer themed candidates; fall back to closest-DPR themed before touching generic pool
  const themedCandidates = candidates.filter(a => creature.theme !== "any" && a.tags?.includes(creature.theme));
  const themedPool2 = pool2.filter(a => creature.theme !== "any" && a.tags?.includes(creature.theme));
  let chosen;
  if (themedPool2.length) {
    chosen = pickRandom(themedPool2);
  } else if (themedCandidates.length) {
    // widen tolerance to 40% and pick randomly - avoids always funnelling to one action
    const wideTolerance = targetDPR * 0.4;
    const wideThemed = themedCandidates.filter(a => Math.abs(valueFn(a) - targetDPR) <= wideTolerance);
    chosen = pickRandom(wideThemed.length ? wideThemed : themedCandidates);
  } else {
    chosen = pickRandom(pool2);
  }
  chosen = { ...chosen, _resolvedDamage: chosen.damage_tiers[tierKey] };

  creature.actions[replaceIdx] = chosen;
}

function fitCloseAction(creature, context) {
  const close = creature.closeAction, primary = creature.actions.find(a => RANGED_TYPES.includes(a.action_type) && a._resolvedDamage);
  if (!close?._resolvedDamage || !primary) return;
  fitActionDamage(close, creature.stats, expectedActionDPR(primary, creature.stats, undefined, context), context);
}

function actionsDPR(actions, stats, context = null) {
  return (actions || []).reduce((sum, a) => sum + expectedActionDPR(a, stats, undefined, context), 0);
}

function fitActionDamage(action, stats, target, context, minimumDie = 4) {
  const match = String(action._resolvedDamage[0]).match(/^(\d+)d(\d+)\s*([+-]\s*\d+)?$/i);
  if (!match && (action._fullClone || !/^\d+([+-]\d+)?$/.test(String(action._resolvedDamage[0])))) return;
  const share = damageShare(action, context);
  if (share <= 0) return;
  let sides = match ? Number(match[2]) : 4;
  const bonus = fixedDamage(action, stats);
  const perUse = target / share;
  if (!action._fullClone) {
    for (const smaller of [12, 10, 8, 6, 4]) {
      if ((sides + 1) / 2 <= perUse) break;
      if (smaller < sides && smaller >= minimumDie) sides = smaller;
    }
  }
  const count = Math.min(100, Math.max(1, Math.floor((perUse - bonus) / ((sides + 1) / 2))));
  const formula = offset => `${count}d${sides}${offset ? (offset > 0 ? "+" : "") + offset : ""}`;
  const value = offset => expectedActionDPR(action, stats, formula(offset), context);
  const lowest = 1 - count - Math.floor(bonus);
  const minimum = action._fullClone ? Math.max(0, lowest) : lowest;
  let low = minimum;
  let high = Math.ceil(perUse + Math.abs(bonus) + sides);
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (value(middle) >= target) high = middle;
    else low = middle + 1;
  }
  const offset = low > minimum && Math.abs(value(low - 1) - target) < Math.abs(value(low) - target) ? low - 1 : low;
  const flat = `1${bonus ? (bonus > 0 ? "-" : "+") + Math.abs(bonus) : ""}`;
  const useFlat = !action._fullClone && minimumDie === 4
    && Math.abs(expectedActionDPR(action, stats, flat, context) - target) < Math.abs(value(offset) - target);
  action._resolvedDamage = [useFlat ? flat : formula(offset), action._resolvedDamage[1]];
}

function applyDamageScale(actions, totalDeltaDPR, stats, context = null) {
  const adjustable = actions.filter(a => a._resolvedDamage && a.action_type !== "util" && /^\d+d\d+/i.test(a._resolvedDamage[0]));
  const current = adjustable.map(a => expectedActionDPR(a, stats, undefined, context));
  const total = current.reduce((sum, dpr) => sum + dpr, 0);
  const target = Math.max(0, total + totalDeltaDPR);
  adjustable.forEach((action, i) => fitActionDamage(action, stats, total ? target * current[i] / total : target / adjustable.length, context));
}

function fitRoutines(creature, target, context) {
  const entries = [], stats = creatureStats(creature), perUse = { ...context, rounds: 1 };
  const primary = creature.spellInfo?.cantrips?.find(spell => spell.name === creature.spellInfo.primaryCantrip && isDamageCantrip(spell, creature.chassisType));
  const limitedActions = [];
  const tier = "tier" + getCRTier(creature.cr);
  const add = (entry, action, damage, ceiling = null, woundedStep = 0, component = null) => {
    if (!/^\d+d\d+\s*([+-]\s*\d+)?$/i.test(damage?.[0] || "")
      && (action._fullClone || !/^\d+([+-]\d+)?$/.test(damage?.[0] || ""))) return;
    const base = expectedActionDPR(action, stats, damage[0], perUse);
    const limit = ceiling ? expectedActionDPR(action, stats, ceiling[0], perUse) : Infinity;
    if (base > 0) entries.push({ entry, action, damage, base, ceiling, limit, maxFactor: limit / base, woundedStep, component });
  };
  for (const action of creature.actions || []) {
    const backup = primary && !action._fullClone && !action.recharge
      && ["mwak", "rwak"].includes(action.action_type) && (!action.activation_type || action.activation_type === "action");
    const ceiling = backup ? action.damage_tiers?.[tier] || action.damage_fallback : null;
    if (ceiling) limitedActions.push(action.id);
    if (action.action_type !== "util") add(action, action, action._resolvedDamage, ceiling);
  }
  for (const key of ["cantrips", "leveled"]) if (creature.spellInfo?.[key]) {
    creature.spellInfo[key] = creature.spellInfo[key].map(spell => {
      const fb = spell.fallback || {};
      if (spell._fullClone || !["attack", "save"].includes(fb.type) || !["action", "bonus"].includes(fb.activation_type || "action")
        || (fb.description && !fb.description.includes("{damage}"))) return spell;
      const copy = { ...spell };
      const action = { action_type: fb.type === "attack" ? "rsak" : "save", attack_ability: creature.spellInfo.castingStat,
        add_modifier: fb.add_modifier === true, on_save: fb.on_save || (spell.cantrip ? "none" : "half"),
        effect: { dc_stat: creature.spellInfo.castingStat, save_stat: fb.save_stat || "wis" } };
      if (fb.damage_parts) {
        const parts = spellDamageParts(spell), base = spellDamageParts(spell, { base: true });
        copy._resolvedDamageParts = parts.map(part => [...part]);
        parts.forEach((part, index) => add(copy, { ...action }, part, spell.cantrip ? null : base[index], 0, index));
      } else if (fb.wounded_damage) {
        const healthy = fb.damage?.[0]?.match(/^(\d+)d(\d+)$/i), wounded = fb.wounded_damage[0]?.match(/^(\d+)d(\d+)$/i);
        if (!healthy || !wounded || healthy[1] !== wounded[1] || Number(wounded[2]) <= Number(healthy[2])
          || Number(healthy[2]) < 4 || Number(wounded[2]) < 6 || fb.damage[1] !== fb.wounded_damage[1]) return spell;
        add(copy, action, spell._resolvedWoundedDamage || fb.wounded_damage, spell.cantrip ? null : fb.wounded_damage, Number(wounded[2]) - Number(healthy[2]));
      } else add(copy, action, spell._resolvedDamage || fb.damage, spell.cantrip ? null : fb.damage);
      return copy;
    });
  }
  creature.traits = (creature.traits || []).map(trait => {
    if (trait.legendary_type !== "action" || (/\d+d\d+/i.test(trait.description || "") && !trait.description.includes("{damage}"))) return trait;
    const copy = { ...trait };
    add(copy, copy, trait._resolvedDamage || trait.damage_fallback);
    return copy;
  });
  const assign = (row, damage) => {
    if (row.component !== null) {
      row.entry._resolvedDamageParts[row.component] = damage;
    } else if (row.woundedStep) {
      const match = damage[0].match(/^(\d+)d(\d+)(.*)$/);
      row.entry._resolvedWoundedDamage = damage;
      row.entry._resolvedDamage = [`${match[1]}d${Math.max(4, Number(match[2]) - row.woundedStep)}${match[3]}`, damage[1]];
    } else row.entry._resolvedDamage = damage;
  };
  const measure = () => estimateCreatureProfile(creature, context).dpr;
  let best = entries.length ? Infinity : measure(), bestError = Math.abs(best - target);
  let formulas = entries.map(row => row.damage);
  const evaluate = (factor, selected = entries) => {
    for (const row of selected) {
      row.action._resolvedDamage = row.damage;
      fitActionDamage(row.action, stats, row.base * Math.min(factor, row.maxFactor), perUse, row.woundedStep ? 6 : 4);
      if (row.ceiling && expectedActionDPR(row.action, stats, undefined, perUse) > row.limit) row.action._resolvedDamage = row.ceiling;
      assign(row, row.action._resolvedDamage);
    }
    const value = measure(), error = Math.abs(value - target);
    if (error < bestError) {
      best = value;
      bestError = error;
      formulas = entries.map(row => row.component !== null ? row.entry._resolvedDamageParts[row.component]
        : row.woundedStep ? row.entry._resolvedWoundedDamage : row.entry._resolvedDamage);
    }
    return value;
  };
  if (entries.length) evaluate(1);
  const minimum = entries.length ? evaluate(0) : best;
  if (entries.length && minimum <= target && bestError > 0.05) {
    let low = 0, high = 1;
    while (evaluate(high) < target && high < 1024) high *= 2;
    for (let i = 0; i < 24; i++) {
      const middle = (low + high) / 2;
      if (evaluate(middle) < target) low = middle;
      else high = middle;
    }
  }
  const restore = () => entries.forEach((row, i) => assign(row, formulas[i]));
  restore();
  const tolerance = Math.max(0.5, target * DPR_TOLERANCE);
  for (const row of entries) {
    if (bestError <= tolerance || minimum > target) break;
    let low = 0, high = 1;
    while (evaluate(high, [row]) < target && high < 1024) high *= 2;
    for (let i = 0; i < 24; i++) {
      const middle = (low + high) / 2;
      if (evaluate(middle, [row]) < target) low = middle;
      else high = middle;
    }
    restore();
  }
  const withinTolerance = bestError <= tolerance;
  creature.damageFit = { target, actual: best, minimum, withinTolerance,
    reason: withinTolerance ? null : minimum > target ? "minimum-damage" : "unfitted-damage" };
  if (primary) creature.damageFit.casterRoutine = { primaryCantrip: primary.name, limitedActions };
  const legendary = estimateCreatureProfile(creature, context).legendaryBudget;
  if (legendary) creature.damageFit.legendary = legendary;
  if ([...(creature.spellInfo?.cantrips || []), ...(creature.spellInfo?.leveled || [])].some(spell => spell.fallback?.wounded_damage)) {
    creature.damageFit.conditional = { assumption: context.targetWounded === false ? "healthy" : "wounded",
      healthy: estimateCreatureProfile(creature, { ...context, targetWounded: false }).dpr,
      wounded: estimateCreatureProfile(creature, { ...context, targetWounded: true }).dpr };
  }
}

function fitBoss(creature, target) {
  const boss = creature.boss, stats = creature.stats;
  const byId = id => creature.actions.find(action => action.id === id);
  const attacks = boss.attackIds.map(byId).filter(Boolean), signature = byId(boss.signatureId);
  const targets = signature?.aoe_targets ?? 1;
  const save = signature ? damageShare(signature) / ((RECHARGE_MULTIPLIERS[signature.recharge] ?? 1) * targets) : 0;
  const budgets = Object.fromEntries(BOSS_DIFFICULTIES.map(d => [d, target * (boss.ratios?.[d] ?? (d === boss.difficulty ? 1 : NaN))]));
  const reaction = creature.traits.find(trait => HIT_BACK[trait.id] && trait.boss_source);
  const reactionHits = reaction ? HIT_BACK_CHANCE[HIT_BACK[reaction.id]] * HIT_CHANCE * (reaction.id === "riposte" ? (1 - (1 - HIT_CHANCE) ** 2) / HIT_CHANCE : 1) : 0;
  const fixed = estimateSpellDPR(creature) + (reaction ? 0 : reactionDPR(creature));
  const { plans } = planBoss({ level: boss.level, rounds: boss.rounds, characterHP: boss.characterHP, budgets, spells: fixed,
    signatureTargets: signature ? targets : 0, signatureSave: save, hitChance: HIT_CHANCE, reactionHits });
  const plan = plans[boss.difficulty];
  for (const action of attacks) fitActionDamage(action, stats, plan.hit * damageShare(action), null);
  if (signature) fitActionDamage(signature, stats, plan.signature * damageShare(signature), null);
  const primary = byId(boss.primaryId);
  creature.traits = creature.traits.flatMap(trait => {
    if (trait.boss_option === "pounce") return plan.pounce && primary ? [{ ...trait, _resolvedDamage: [...primary._resolvedDamage] }] : [];
    if (trait === reaction) return [{ ...trait, _resolvedDamage: [...byId(trait.boss_source)._resolvedDamage] }];
    if (trait.boss_option !== "area") return [trait];
    if (!plan.burst) {
      const { _resolvedDamage, damage_fallback, aoe_targets, push_description, push_summary, ...rest } = trait;
      return [{ ...rest, save_stat: "str", on_save: "none", description: push_description, legendary_summary: push_summary }];
    }
    const { push_description, push_summary, ...area } = trait;
    fitActionDamage(area, stats, plan.area * damageShare(area), null);
    return [area];
  });
  boss.attacks = plan.attacks;
  boss.plan = { hit: plan.hit, signature: plan.signature, area: plan.area, pounce: plan.pounce, burst: plan.burst };
  const actual = estimateCreatureProfile(creature).dpr;
  const withinTolerance = Math.abs(actual - target) <= Math.max(0.5, target * DPR_TOLERANCE);
  creature.damageFit = { target, actual, minimum: 0, withinTolerance,
    reason: withinTolerance ? null : actual > target ? "minimum-damage" : "unfitted-damage", boss: boss.plan };
}

export function budgetHP(creature, targets) {
  const healing = targets.fight ? healingHP(creature, targets.fight) : 0;
  if (healing) creature.hpFit = { target: targets.hp, healing };
  else delete creature.hpFit;
  return Math.max(1, Math.round(targets.hp - healing));
}

export async function calibrateCreature(creature, targets, context = null) {
  creature.stats = creatureStats(creature);
  const profile = estimateCreatureProfile(creature, context);

  const targetDPR = Math.max(0, targets.dpr);

  const dprRatio = profile.dpr > 0 ? targetDPR / profile.dpr : 1;

  creature.stats.hp = budgetHP(creature, targets);

  if (context) {
    fitRoutines(creature, targetDPR, context);
    fitCloseAction(creature, context);
    return creature;
  }

  if (creature.boss) {
    fitBoss(creature, targetDPR);
    return creature;
  }

  if (creature.actions.length) {
    // Solve for action total once legendary DPR is added back on top so it lands on targetDPR.
    const spellDPR = estimateSpellDPR(creature);
    const actionTotal = () => actionTotalFor(creature, Math.max(0, targetDPR - spellDPR - reactionDPR(creature) - lairDPR(creature)), attackShare(creature));
    let targetActionTotal = actionTotal();

    if (Math.abs(dprRatio - 1) > DPR_TOLERANCE) {
      await swapActionForDPR(creature, targetActionTotal / creature.actions.length, context);
      targetActionTotal = actionTotal();
    }

    const remaining = targetActionTotal - actionsDPR(creature.actions, creature.stats, context);
    if (Math.abs(remaining) > ACTION_DPR_TOLERANCE) {
      applyDamageScale(creature.actions, remaining, creature.stats, context);
    }
  }
  fitCloseAction(creature, context);

  return creature;
}
