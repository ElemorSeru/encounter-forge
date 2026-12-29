import { random, rollD20, rollDamage, rollOutcome, multiplyDamage } from "./probability.mjs";

import { rollAttackParts, rollSaveParts, applySaveParts, validateSaveRounding } from "./damage-parts.mjs";

import { validateCombatants } from "./combat-schema.mjs";
import { controlPreference } from "./control-policy.mjs";
import { areaPolicy } from "./area-policy.mjs";
import { combatEffects, combatAttackState, incapacitated, canCast } from "./combat-effects.mjs";

import { conditionImmune, canAffect, frightened, needsConditionSave } from "./combat-conditions.mjs";

export { validateCombatants } from "./combat-schema.mjs";

export function simulate(actors, { seed = 1, maxRounds = 20, focus = "weakest", targeting = {}, trace = false, recordActions = false, saveRounding = "per-type", rollRandom = null } = {}, seedForTarget) {
  validateCombatants(actors);
  validateSaveRounding(saveRounding);
  if (typeof recordActions !== "boolean") throw new Error("Invalid action recording option");
  if (!Number.isInteger(maxRounds) || maxRounds < 1 || maxRounds > 1000) throw new Error("Invalid research timeout");
  if (!["weakest", "spread", "random"].includes(focus)) throw new Error("Unknown targeting policy");
  if (rollRandom !== null && typeof rollRandom !== "function") throw new Error("Invalid combat random source");
  const rng = rollRandom || random(seed), log = [], sides = [...new Set(actors.map(a => a.side))];
  if (!targeting || ![Object.prototype, null].includes(Object.getPrototypeOf(targeting))
    || Object.entries(targeting).some(([side, policy]) => !sides.includes(side) || !["weakest", "spread", "random"].includes(policy))) {
    throw new Error("Invalid side targeting policy");
  }
  const targetPolicy = side => Object.hasOwn(targeting, side) ? targeting[side] : focus;
  const initiative = actor => {
    const prepared = actor.preparedInitiative;
    if (!prepared) return rollD20(rng, actor.initiativeAdvantage || 0) + (actor.initiative || 0);
    return prepared.fixed ?? (rollD20(rng, prepared.advantage, undefined, prepared) + rollOutcome(prepared.bonus, rng));
  };
  const roster = actors.map((a, index) => Object.assign({}, a, { maxHP: a.hp, hp: a.currentHP ?? a.hp, tempHP: a.tempHP ?? 0, turns: 0, clock: 0, index,
    ...(a.resources ? { resources: { ...a.resources } } : {}),
    ...(a.relentlessRage ? { relentlessRage: { ...a.relentlessRage } } : {}),
    dead: a.dead === true || (a.deathRule === "monster" && a.currentHP === 0), hasAreas: a.actions.some(action => action.area),
    buffs: [], concentration: null, reactionReady: a.reactionReady ?? true, castThisTurn: [],
    conditions: [], actions: a.actions.map(action => Object.assign({}, action, { ready: true, remaining: action.uses ?? Infinity })),
    legendary: a.legendary ?? 0, legendaryLeft: a.legendary ?? 0, legendaryUsed: [],
    initiativeRoll: a.joins ? null : initiative(a), suppression: [], firstKnockout: null, knockouts: 0, shiftsDone: 0, lastStandUsed: false, dormant: !!a.joins }));
  const waiting = roster.filter(actor => actor.joins);
  for (const summon of waiting) roster.splice(roster.indexOf(summon), 1);
  const order = [...roster].sort((a, b) => b.initiativeRoll - a.initiativeRoll || a.index - b.index);
  for (const summon of waiting) {
    let at = order.findIndex(actor => actor.id === summon.joins.source) + 1;
    while (order[at]?.joins?.source === summon.joins.source) at++;
    order.splice(at, 0, summon);
  }
  const legendaryActors = order.filter(actor => actor.actions.some(action => action.activation === "legendary"));
  const lairActors = order.filter(actor => actor.actions.some(action => action.activation === "lair"));
  const targetRotations = new Map(), cleaves = new Map();
  for (const side of sides.filter(side => targetPolicy(side) === "spread")) {
    const start = kind => random(seedForTarget(`combat-targeting:${side}:${kind}`, seed >>> 0))();
    targetRotations.set(side, { hostile: { start: start("hostile"), next: null }, friendly: { start: start("friendly"), next: null } });
  }
  const targetDraws = new Map();
  for (const side of sides.filter(side => targetPolicy(side) === "random")) {
    const draw = kind => random(seedForTarget(`combat-targeting:${side}:${kind}`, seed >>> 0));
    targetDraws.set(side, { hostile: draw("hostile"), friendly: draw("friendly") });
  }
  const metrics = Object.fromEntries(sides.map(side => [side, { damage: 0, temporaryDamage: 0, overkill: 0, healing: 0, resources: 0, resourceUses: {}, denied: 0, turns: 0,
    attacks: 0, hits: 0, criticals: 0, uses: {}, concentrationChecks: 0, concentrationBroken: 0, reactions: 0, preventedHPDamage: 0,
    friendlyDamage: 0, friendlyTemporaryDamage: 0, friendlyOverkill: 0, friendlyPreventedHPDamage: 0 }]));
  const alive = side => roster.some(a => a.side === side && a.hp > 0);
  const available = action => action.ready && action.remaining > 0;
  const costs = action => action.consumption ? Object.entries(action.consumption) : action.resource ? [[action.resource, 1]] : [];
  const routines = new Map([...roster, ...waiting].map(actor => [actor, (actor.routines || actor.actions
    .filter(action => (action.activation || "action") === "action").map(action => [action.id])).map(row => {
    const selected = (Array.isArray(row) ? row : row.actions).map(id => actor.actions.find(action => action.id === id));
    const needed = Object.create(null);
    if (row.resource) needed[row.resource] = 1;
    for (const action of selected) for (const [key, amount] of costs(action)) needed[key] = (needed[key] || 0) + amount;
    return { row, selected, needed: Object.entries(needed) };
  })]));
  const permitted = (actor, when, round) => (!when?.minRound || round >= when.minRound)
    && (when?.hpFractionAtMost === undefined || actor.hp / actor.maxHP <= when.hpFractionAtMost)
    && (!when?.notConcentrating || !actor.concentration);
  const usable = (actor, action, round, followup = false) => available(action) && costs(action).every(([key, amount]) => actor.resources[key] >= amount) && permitted(actor, action.when, round)
    && (!action.transferMark || (actor.concentration?.id === action.transferMark
      && actor.concentration.droppedTurn !== undefined && actor.concentration.droppedTurn < turn))
    && (followup || action.activation !== "bonus" || (turnState?.actor === actor && turnState.bonusReady))
    && (followup || action.activation !== "reaction" || actor.reactionReady)
    && (!action.requiresSight || !actor.conditions.some(effect => effect.name === "blinded"))
    && (!action.requiresConcentration || actor.concentration?.id === action.requiresConcentration) && canCast(actor, action) && effects.rageUsable(actor, action)
    && (!action.afterShift || actor.shiftsDone > 0);
  const spend = (actor, resource, amount = 1) => {
    if (!resource) return;
    actor.resources[resource] -= amount;
    metrics[actor.side].resources += amount;
    metrics[actor.side].resourceUses[resource] = (metrics[actor.side].resourceUses[resource] || 0) + amount;
  };
  const actionUses = recordActions ? new Map([...roster, ...waiting].map(actor => [actor.id, new Map()])) : null;
  const event = data => { if (trace) log.push(data); };
  const effects = combatEffects(roster, rng, metrics, spend, event);
  const attacks = combatAttackState(event);
  const areas = areaPolicy(roster, effects.defenses, saveRounding);
  let rounds = 0, turn = 0, finished = false, turnState;
  function targets(source, action) {
    if (action.kind === "rage" || action.kind === "parry") return [source];
    if (action.area) return areas.select(source, action).targets;
    let pool = action.kind === "heal" ? roster.filter(a => a.side === source.side && !a.dead && a.hp < a.maxHP) : roster.filter(a => a.side !== source.side && a.hp > 0);
    if (action.targetIds) {
      const fixed = roster.filter(actor => actor.hp > 0 && action.targetIds.includes(actor.id));
      return fixed.every(target => canAffect(source, target, action)) ? fixed : [];
    }
    if (action.kind === "buff") pool = roster.filter(a => a.side === source.side && a.hp > 0);
    if (action.transferMark) pool = pool.filter(a => a.id !== source.concentration?.target);
    if (action.self) pool = pool.filter(a => a === source);
    if (action.excludeSelf) pool = pool.filter(a => a !== source);
    if (action.kind === "heal") pool = pool.filter(a => a.hp < Math.floor(a.maxHP * (action.healingCap ?? 1))
      && (action.targetHPFractionAtMost === undefined || a.hp / a.maxHP <= action.targetHPFractionAtMost));
    pool = pool.filter(target => canAffect(source, target, action) && (!action.cleave || action.cleave.reachable.includes(target.id)));
    if (!pool.length) return [];
    if (targetPolicy(source.side) === "weakest" || action.kind === "heal") {
      if (!action.targets || action.targets === 1) {
        let weakest = pool[0];
        for (let i = 1; i < pool.length; i++) {
          const target = pool[i];
          if (target.hp < weakest.hp || target.hp === weakest.hp && target.index < weakest.index) weakest = target;
        }
        return [weakest];
      }
      return pool.sort((a, b) => a.hp - b.hp || a.index - b.index).slice(0, action.targets);
    }
    if (targetPolicy(source.side) === "random") {
      const draw = targetDraws.get(source.side)[action.kind === "buff" ? "friendly" : "hostile"], count = Math.min(action.targets || 1, pool.length);
      for (let i = 0; i < count; i++) {
        const j = i + Math.floor(draw() * (pool.length - i));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      return pool.slice(0, count);
    }
    const rotation = targetRotations.get(source.side)[action.kind === "buff" ? "friendly" : "hostile"];
    const offset = rotation.next === null ? Math.floor(rotation.start * pool.length) : Math.max(0, pool.findIndex(target => target.index >= rotation.next));
    return [...pool.slice(offset), ...pool.slice(0, offset)].slice(0, action.targets || 1);
  }
  function advanceTargets(source, action, selected) {
    if (targetPolicy(source.side) !== "spread" || action.kind === "heal" || action.targetIds || action.targetGroups || !selected.length) return;
    const rotation = targetRotations.get(source.side)[action.kind === "buff" ? "friendly" : "hostile"];
    rotation.next = (selected.at(-1).index + 1) % roster.length;
  }
  function shiftCheck(actor, round) {
    const shift = actor.shift;
    while (actor.hp > 0 && actor.shiftsDone < shift.at.length && actor.hp <= actor.maxHP * shift.at[actor.shiftsDone]) {
      actor.shiftsDone++;
      if (shift.ac) actor.ac -= shift.ac;
      if (shift.legendary) { actor.legendary += shift.legendary; actor.legendaryLeft += shift.legendary; }
      if (shift.attacks) for (const action of actor.actions) if (action.strikes && (action.activation || "action") === "action") action.strikes += shift.attacks;
      if (shift.temp) actor.tempHP = Math.max(actor.tempHP, shift.temp);
      if (shift.doubles) actor.doubles = (actor.doubles ?? 0) + shift.doubles;
      if (shift.recharge) for (const action of actor.actions) if (action.recharge) action.ready = true;
      if (shift.widen && actor.shiftsDone === 2) actor.actions.find(action => action.id === shift.widen).targets = 2;
      if (shift.hazard && actor.shiftsDone === 2) {
        const hazard = actor.actions.find(action => action.id === shift.hazard);
        hazard.damage = String(2 * Number(hazard.damage));
      }
      event({ event: "shift", round, source: actor.id, kind: shift.kind, stage: actor.shiftsDone });
      for (const summon of waiting) if (summon.dormant && summon.joins.source === actor.id && summon.joins.stage === actor.shiftsDone) {
        summon.dormant = false;
        roster.push(summon);
        event({ event: "summon-join", round, source: summon.id, by: actor.id });
      }
    }
  }
  function takeBonus(actor, round) {
    if (sides.some(side => !alive(side))) return;
    const bonus = actor.actions.find(a => a.activation === "bonus" && usable(actor, a, round) && targets(actor, a).length);
    if (bonus) apply(actor, bonus, round);
  }
  function cleave(source, action, target, round) {
    const feature = action.cleave;
    if (!feature || cleaves.get(source.id) === turn || source.hp <= 0 || incapacitated(source)) return;
    const reachable = feature.reachable.filter(id => id !== target.id
      && feature.adjacent.some(pair => pair.includes(target.id) && pair.includes(id)));
    const extra = { ...action, strikes: 1, cleave: { ...feature, reachable } };
    const reduce = formula => feature.modifier > 0 ? `${formula}-${feature.modifier}` : formula;
    if (extra.damageParts) extra.damageParts = extra.damageParts.map((part, index) => index === action.attackProfile.damagePart
      ? { ...part, damage: reduce(part.damage) } : part);
    else extra.damage = reduce(extra.damage);
    if (extra.woundedDamage) extra.woundedDamage = reduce(extra.woundedDamage);
    const selected = targets(source, extra);
    if (!selected.length || !usable(source, extra, round, true)) return;
    cleaves.set(source.id, turn);
    event({ event: "cleave", round, turn, source: source.id, action: action.id, trigger: target.id, target: selected[0].id });
    apply(source, extra, round, selected[0], true);
  }
  function apply(source, action, round, reactionTarget, followup = false) {
    const selected = reactionTarget ? [reactionTarget] : targets(source, action);
    if (source.hp <= 0 || incapacitated(source) || !usable(source, action, round, followup) || !selected.length
      || selected.some(target => !canAffect(source, target, action) || (action.cleave && !action.cleave.reachable.includes(target.id)))) return false;
    if (action.area) {
      const choice = areas.select(source, action);
      event({ event: "area-choice", round, source: source.id, action: action.id, choice: choice.choice, targets: selected.map(target => target.id), score: choice.value });
    }
    if (!followup) {
      if (action.activation === "bonus") turnState.bonusReady = false;
      for (const [key, amount] of costs(action)) spend(source, key, amount);
      effects.start(source, action);
      if (Number.isFinite(action.remaining)) { action.remaining--; metrics[source.side].resources++; }
      if (action.recharge) action.ready = false;
    }
    metrics[source.side].uses[action.id] = (metrics[source.side].uses[action.id] || 0) + 1;
    if (actionUses) { const uses = actionUses.get(source.id); uses.set(action.id, (uses.get(action.id) || 0) + 1); }
    if (action.kind === "rage") { effects.rage(source, action); return true; }
    if (action.kind === "parry") {
      event({ event: "parry", round, source: source.id, action: action.id, acBonus: action.bonus });
      return true;
    }
    if (action.kind === "mark") {
      source.concentration.target = selected[0].id;
      delete source.concentration.droppedTurn;
      advanceTargets(source, action, selected);
      event({ event: "mark", round, turn, source: source.id, action: action.id, target: selected[0].id, transfer: !!action.transferMark });
      return true;
    }
    if (action.kind === "buff") {
      advanceTargets(source, action, selected);
      for (const target of selected) effects.add(source, target, action);
      event({ round, source: source.id, action: action.id, event: "buff", targets: selected.map(target => target.id) });
      return true;
    }
    const members = source.minion?.memberHP && action.kind !== "heal" ? Math.ceil(source.hp / source.minion.memberHP) : 0;
    const dealt = members ? { ...action, ...(action.damage ? { damage: multiplyDamage(action.damage, members) } : {}),
      ...(action.woundedDamage ? { woundedDamage: multiplyDamage(action.woundedDamage, members) } : {}),
      ...(action.damageParts ? { damageParts: action.damageParts.map(part => ({ ...part, damage: multiplyDamage(part.damage, members) })) } : {}) } : action;
    const sharedParts = action.kind === "save" && action.damageParts ? rollSaveParts(dealt, rng) : null;
    const sharedDamage = !action.damageParts && ((action.kind === "save" && selected.length > 1) || action.sharedHealing)
      ? rollDamage(dealt.damage || "0", rng, { maximize: action.kind === "heal" && !!source.healingFeatures?.supremeHealing && (!!action.spell || action.resource === "channel") }) : null;
    const maximize = action.kind === "heal" && !!source.healingFeatures?.supremeHealing && (!!action.spell || action.resource === "channel");
    let healingLeft = action.healingPool ? rollDamage(action.damage, rng, { maximize }) : Infinity;
    const healingBonus = source.healingFeatures?.discipleOfLife && action.spell?.slot ? 2 + action.spell.level : 0;
    let healedOther = false;
    let bonusLeft = (action.firstDamageBonus || 0) * (members || 1);
    const canContinue = () => source.hp > 0 && !incapacitated(source)
      && (!action.requiresConcentration || source.concentration?.id === action.requiresConcentration);
    for (let strike = 0; strike < (action.strikes || 1); strike++) {
      if (!canContinue()) break;
      const strikeTargets = strike ? targets(source, action) : selected;
      const knockedOut = [];
      advanceTargets(source, action, strikeTargets);
      for (const target of strikeTargets) {
        if (action.kind === "attack" && !canContinue()) break;
        if (target.dead || (action.kind === "attack" && target.hp <= 0)) continue;
        if (!canAffect(source, target, action)) continue;
        let hit = true, critical = false, half = false, failed = false;
        if (action.kind === "attack") {
          const disadvantage = action.advantage < 0 || frightened(source) || source.conditions.some(c => ["poisoned", "restrained", "blinded"].includes(c.name));
          effects.extendRage(source, target, "attack");
          const reckless = attacks.advantage(source, action, target);
          const studied = source.studied?.target === target.id;
          if (studied) {
            source.studied = null;
            event({ event: "studied-attack", round, source: source.id, target: target.id });
          }
          const favorable = reckless || studied || action.advantage > 0 || target.conditions.some(c => ["stunned", "restrained", "blinded"].includes(c.name));
          const advantage = Number(favorable) - Number(disadvantage);
          const ac = target.ac + effects.bonus(target, "acBonus");
          const { roll, total } = effects.attack(source, action, advantage, ac);
          critical = roll >= (action.critical || 20) && roll !== 1;
          hit = critical || (roll !== 1 && total >= ac);
          if (hit && !critical && target.reactionReady && !incapacitated(target)) {
            const reaction = target.actions.find(candidate => {
              if (candidate.activation !== "reaction" || candidate.trigger !== "hit" || !usable(target, candidate, round)) return false;
              if (candidate.kind === "parry") return (action.attackProfile?.type ?? action.attackType) === "melee" && total < ac + candidate.bonus;
              const existing = Math.max(0, ...target.buffs.filter(effect => effect.id === candidate.id).map(effect => effect.acBonus || 0));
              return total < ac + Math.max(0, candidate.effect.acBonus - existing);
            });
            if (reaction && apply(target, reaction, round)) hit = reaction.kind !== "parry" && total >= target.ac + effects.bonus(target, "acBonus");
          }
          if (!hit && source.studiedAttacks) source.studied = { target: target.id, until: source.turns + 1 };
          const reach = action.attackProfile?.type ?? action.attackType;
          if (!hit && reach === "melee" && target.reactionReady && target.hp > 0 && !incapacitated(target) && source.hp > 0) {
            const reaction = target.actions.find(candidate => candidate.activation === "reaction" && candidate.trigger === "melee-miss" && usable(target, candidate, round));
            if (reaction) {
              event({ event: "reaction-trigger", round, source: target.id, attacker: source.id, action: reaction.id, damage: 0 });
              apply(target, reaction, round, source);
            }
          }
          metrics[source.side].attacks++;
          if (hit) metrics[source.side].hits++;
          if (critical) metrics[source.side].criticals++;
          if (hit && target.doubles > 0 && rng() < target.doubles / (target.doubles + 1)) {
            target.doubles--;
            event({ event: "double-hit", round, source: source.id, action: action.id, target: target.id, left: target.doubles });
            continue;
          }
        } else if (action.kind === "retort" || action.kind === "hazard") {
          hit = true;
        } else if (action.kind === "save") {
          effects.extendRage(source, target, "save");
          failed = needsConditionSave(target, action)
            && effects.save(target, action.save, action.dc, 0, action.conditions ?? action.condition);
          hit = failed || action.onSave === "half" || action.onSave === "full";
          half = !failed && action.onSave === "half";
        }
        const frenzy = action.kind === "attack" && hit ? attacks.frenzy(source, action, target) : 0;
        const defenses = effects.defenses(target), damageAction = effects.rageAttack(source, dealt, frenzy);
        const immune = action.kind !== "heal" && target.immunities?.includes(action.damageType);
        const resistant = action.kind !== "heal" && (defenses.resistances?.includes(action.damageType)
          || (action.kind === "attack" && action.magical === false && !action.spell && target.nonmagicalAttackResistances?.includes(action.damageType)));
        let amount = 0, parts;
        half ||= !hit && action.onMiss === "half";
        if (action.damageParts) {
          parts = sharedParts ? applySaveParts(sharedParts, defenses, failed, action.onSave, saveRounding)
            : hit ? rollAttackParts(damageAction, defenses, rng, critical, source)
            : action.damageParts.map(part => ({ damageType: part.damageType, amount: 0 }));
          amount = parts.reduce((sum, part) => sum + part.amount, 0);
          if (sharedParts) amount = Math.trunc(amount);
        } else if ((hit || half) && !immune) {
          const formula = dealt.woundedDamage && target.hp < target.maxHP ? dealt.woundedDamage : damageAction.damage || "0";
          amount = action.healingPool ? healingLeft : sharedDamage ?? rollDamage(formula, rng, { critical, maximize });
          amount += bonusLeft;
          bonusLeft = 0;
          if (action.kind === "save" && saveRounding !== "per-type") {
            parts = applySaveParts([{ damageType: action.damageType, amount }], defenses, failed, action.onSave, saveRounding);
            amount = Math.trunc(parts[0].amount);
          } else {
            if (half) amount = Math.floor(amount / 2);
            if (resistant) amount = Math.floor(amount / 2);
            if (action.kind !== "heal" && target.vulnerabilities?.includes(action.damageType)) amount *= 2;
          }
        }
        if (action.kind === "heal") {
          amount = Math.min(amount + healingBonus, Math.floor(target.maxHP * (action.healingCap ?? 1)) - target.hp);
          target.hp += amount;
          healingLeft -= amount;
          healedOther ||= target !== source && amount > 0;
          metrics[source.side].healing += amount;
        } else {
          if (target.minion && (!hit || half)) amount = 0;
          const spill = target.minion && action.kind === "attack" && !action.spell ? amount - target.hp : 0;
          const absorbed = Math.min(target.tempHP, amount), hpDamage = amount - absorbed;
          const appliedParts = parts ?? [{ damageType: action.damageType, amount }];
          const unprotected = appliedParts.filter(part => !target.preventZeroHP?.includes(part.damageType)).reduce((sum, part) => sum + part.amount, 0);
          const floor = target.hp > 0 && unprotected < target.hp + target.tempHP
            && appliedParts.some(part => part.amount > 0 && target.preventZeroHP?.includes(part.damageType)) ? 1 : 0;
          const remaining = Math.max(floor, target.hp - hpDamage), lost = target.hp - remaining;
          target.tempHP -= absorbed;
          const friendly = source.side === target.side;
          metrics[source.side][friendly ? "friendlyTemporaryDamage" : "temporaryDamage"] += absorbed;
          metrics[source.side][friendly ? "friendlyDamage" : "damage"] += lost;
          metrics[source.side][friendly ? "friendlyOverkill" : "overkill"] += floor ? 0 : Math.max(0, hpDamage - target.hp);
          metrics[source.side][friendly ? "friendlyPreventedHPDamage" : "preventedHPDamage"] += floor ? hpDamage - lost : 0;
          const stand = remaining === 0 && target.hp > 0 && target.lastStand === true && !target.lastStandUsed;
          target.hp = stand ? 1 : effects.survive(target, remaining, hpDamage);
          if (stand) {
            target.lastStandUsed = true;
            for (const held of target.actions) if (held.recharge) held.ready = true;
            target.legendaryLeft = target.legendary;
            event({ event: "last-stand", round, source: target.id });
          }
          if (!target.hp && lost > 0) knockedOut.push(target);
          if (!target.hp && lost > 0) for (const caster of roster) {
            if (caster.concentration?.target !== target.id || caster.concentration.droppedTurn !== undefined) continue;
            caster.concentration.droppedTurn = turn;
            event({ event: "mark-dropped", round, turn, source: caster.id, target: target.id });
          }
          if (!target.hp && lost > 0) target.knockouts++;
          if (!target.hp && lost > 0 && target.firstKnockout === null) target.firstKnockout = { round, beforeFirstTurn: target.turns === 0 };
          if (spill > 0 && !target.hp) {
            let left = spill;
            for (const next of roster) {
              if (next === target || next.minion?.kind !== target.minion.kind || next.hp <= 0) continue;
              const taken = next.minion.memberHP ? Math.min(next.hp, left - left % next.minion.memberHP) : next.hp;
              if (!taken || left < taken) break;
              left -= taken;
              metrics[source.side].damage += taken;
              next.hp -= taken;
              event({ event: "overkill", round, source: source.id, action: action.id, target: next.id, amount: taken });
              if (next.hp) continue;
              next.knockouts++;
              if (next.firstKnockout === null) next.firstKnockout = { round, beforeFirstTurn: next.turns === 0 };
              knockedOut.push(next);
            }
          }
          for (const part of appliedParts) if (amount > 0 && part.amount > 0) target.suppression.push(part.damageType);
          for (const condition of action.conditions ?? (action.condition ? [action.condition] : [])) {
            if (failed && !target.dead && !conditionImmune(target, condition)) effects.add(source, target, { ...action, condition });
          }
          effects.damage(target, amount);
          if (target.shift) shiftCheck(target, round);
          if (hit && !target.dead && action.onHit) {
            const rider = action.onHit, required = needsConditionSave(target, rider);
            const riderFailed = required && effects.save(target, rider.save, rider.dc, 0, rider.conditions);
            for (const condition of rider.conditions) {
              if (riderFailed && !conditionImmune(target, condition)) effects.add(source, target,
                { id: action.id, kind: "save", dc: rider.dc, save: rider.save, condition, conditionExpiry: rider.expires });
            }
            event({ event: "rider-save", round, source: source.id, action: action.id, target: target.id, failed: riderFailed, ...(!required ? { skipped: true } : {}) });
          }
        }
        event({ round, source: source.id, action: action.id, target: target.id, hit, critical, amount, hp: target.hp, ...(parts ? { parts } : {}), ...(followup ? { cleave: true } : {}) });
        if (action.kind === "attack") effects.knockouts(source, knockedOut.splice(0), round);
        if (action.kind !== "heal" && target.hp > 0 && !incapacitated(target)) {
          const reaction = target.actions.find(candidate => {
            if (candidate.activation !== "reaction" || !usable(target, candidate, round)) return false;
            if (candidate.trigger === "damage") return amount > 0 && source.hp > 0 && target.retaliation.nearby.includes(source.id);
            const reach = action.attackProfile?.type ?? action.attackType;
            if (candidate.trigger === "melee-hit") return action.kind === "attack" && reach === "melee" && 0 < amount && source.hp > 0;
            if (candidate.trigger === "heavy-hit") return action.kind === "attack" && candidate.damageThreshold <= amount && source.hp > 0;
            return action.kind === "attack" && candidate.trigger === "attack-damage"
              && amount >= candidate.damageThreshold && targets(target, candidate).length;
          });
          if (reaction) {
            event({ event: "reaction-trigger", round, source: target.id, attacker: source.id, action: reaction.id, damage: amount });
            const back = ["melee-hit", "heavy-hit"].includes(reaction.trigger);
            apply(target, reaction, round, back ? source : reaction.trigger === "damage" ? source : undefined);
          }
        }
        if (action.kind === "attack" && hit) cleave(source, action, target, round);
        if (!followup && turnState?.actor === source && action.kind === "attack" && !action.spell && (action.activation || "action") === "action") {
          turnState.attacks++;
          if (source.bonusTiming?.afterAttacks === turnState.attacks) takeBonus(source, round);
        }
      }
      effects.knockouts(source, knockedOut, round);
    }
    if (action.kind === "heal" && healedOther && action.spell?.slot && source.healingFeatures?.blessedHealer) {
      const amount = Math.min(2 + action.spell.level, source.maxHP - source.hp);
      source.hp += amount;
      metrics[source.side].healing += amount;
      event({ event: "self-healing", source: source.id, action: action.id, amount, hp: source.hp });
    }
    return true;
  }
  for (let round = 1; round <= maxRounds && !finished; round++) {
    rounds = round;
    for (const actor of lairActors) {
      if (actor.hp <= 0 || incapacitated(actor) || sides.some(side => !alive(side))) continue;
      const action = actor.actions.find(a => a.activation === "lair" && usable(actor, a, round));
      if (action && apply(actor, action, round)) event({ event: "lair-use", source: actor.id, action: action.id, round });
    }
    if (sides.some(side => !alive(side))) { finished = true; break; }
    for (const actor of order) {
      if (actor.dormant) continue;
      if (sides.some(side => !alive(side))) { finished = true; break; }
      for (const combatant of roster) combatant.castThisTurn = [];
      turn++;
      actor.clock++;
      turnState = { actor, attacks: 0, bonusReady: true };
      attacks.beginTurn(actor, turn);
      effects.turnStart(actor);
      if (actor.hp <= 0) { effects.turnEnd(actor); continue; }
      effects.auras(actor, round);
      actor.turns++;
      actor.legendaryLeft = actor.legendary;
      actor.legendaryUsed = [];
      if (actor.legendary) event({ event: "legendary-refresh", source: actor.id, round, remaining: actor.legendaryLeft });
      const healing = [].concat(actor.regeneration ?? []).filter(source => !source.stoppedBy?.some(type => actor.suppression.includes(type))
        && (!source.belowHalf || actor.hp * 2 < actor.maxHP));
      for (const source of healing) {
        const amount = Math.min(source.amount, actor.maxHP - actor.hp);
        actor.hp += amount;
        metrics[actor.side].healing += amount;
        if (amount > 0) event({ event: "regeneration", round, source: actor.id, amount });
      }
      actor.suppression = [];
      for (const action of actor.actions) if (!action.ready && action.recharge && 1 + Math.floor(rng() * 6) >= action.recharge) action.ready = true;
      if (incapacitated(actor)) metrics[actor.side].denied++;
      else {
        metrics[actor.side].turns++;
        if (actor.bonusTiming === "before") {
          takeBonus(actor, round);
          if (sides.some(side => !alive(side))) { finished = true; break; }
        }
        const availableRoutines = routines.get(actor);
        const legal = ({ row, selected, needed }) => {
          if (actor.hp <= 0 || incapacitated(actor)) return false;
          const casts = [...actor.castThisTurn];
          for (const action of selected) {
            if (!canCast(actor, action, casts)) return false;
            if (action.spell) casts.push({ ...action.spell, activation: action.activation || "action" });
          }
          return permitted(actor, row.when, round) && needed.every(([key, amount]) => actor.resources[key] >= amount)
            && selected.every(a => usable(actor, a, round) && targets(actor, a).length);
        };
        let routine = actor.shift?.option && actor.shiftsDone ? availableRoutines.find(row => row.selected.some(action => action.id === actor.shift.option) && legal(row)) : null;
        if (!routine && (actor.routinePreference === "control" || actor.hasAreas)) {
          const choices = availableRoutines.filter(legal).map(routine => {
            const { selected } = routine;
            return { routine, control: actor.routinePreference === "control" ? controlPreference(actor, selected, order, targets) : 0,
              damage: actor.hasAreas ? areas.score(actor, selected, targets) : 0,
              limited: actor.hasAreas ? selected.filter(action => action.uses !== undefined || action.recharge || action.resource || action.consumption).length : 0 };
          }).filter(choice => choice.control >= 0);
          choices.sort((a, b) => b.control - a.control || b.damage - a.damage || a.limited - b.limited);
          routine = choices[0]?.routine;
        } else if (!routine) routine = availableRoutines.find(legal);
        spend(actor, routine?.row.resource);
        for (const action of routine?.selected || []) {
          apply(actor, action, round);
          if (sides.some(side => !alive(side))) break;
        }
        if (sides.some(side => !alive(side))) { finished = true; break; }
        if (actor.bonusTiming === undefined || actor.bonusTiming === "after") takeBonus(actor, round);
      }
      effects.turnEnd(actor);
      for (const source of roster) {
        const hazard = source.shiftsDone && source !== actor && actor.hp > 0 && source.actions.find(action => action.kind === "hazard");
        if (hazard && hazard.reach.includes(actor.id)) apply(source, hazard, round, actor, true);
      }
      if (actor.studied && actor.turns >= actor.studied.until) actor.studied = null;
      for (const other of legendaryActors) {
        if (other === actor || other.hp <= 0 || incapacitated(other) || sides.some(side => !alive(side))) continue;
        const action = other.actions.find(a => a.activation === "legendary" && usable(other, a, round) && (a.cost || 1) <= other.legendaryLeft
          && !(a.once && other.legendaryUsed.includes(a.id)));
        if (action && apply(other, action, round)) {
          other.legendaryLeft -= action.cost || 1;
          if (action.once) other.legendaryUsed.push(action.id);
          event({ event: "legendary-use", source: other.id, action: action.id, after: actor.id, round, cost: action.cost || 1, remaining: other.legendaryLeft });
        }
      }
      if (sides.some(side => !alive(side))) { finished = true; break; }
    }
  }
  const remaining = sides.filter(side => alive(side));
  return { status: remaining.length < 2 ? "resolved" : "timeout", winner: remaining.length === 1 ? remaining[0] : null, mutualDefeat: remaining.length === 0,
    rounds, metrics, saveRounding, ...(actionUses ? { actionUses: Object.fromEntries([...actionUses].map(([id, uses]) => [id, Object.fromEntries(uses)])) } : {}), actors: [...roster, ...waiting.filter(a => a.dormant)].map(a => ({ id: a.id, side: a.side, hp: a.hp, maxHP: a.maxHP, tempHP: a.tempHP, turns: a.turns,
      resources: { ...a.resources }, knockouts: a.knockouts, firstKnockout: a.firstKnockout,
      ...(a.rage ? { rage: a.rageState ? { ...a.rageState } : null } : {}),
      ...(a.deathRule ? { deathRule: a.deathRule, dead: a.dead } : {}),
      ...(a.relentlessRage ? { relentlessRage: { uses: a.relentlessRage.uses, dc: 10 + 5 * a.relentlessRage.uses } } : {}),
      concentration: a.concentration?.id || null, buffs: a.buffs.map(effect => effect.id), conditions: a.conditions.map(effect => effect.name) })), log,
    assumptions: ["Open target access and declared target counts", "Ordered legal routines with first available choice",
      ...(actors.some(actor => actor.routinePreference === "control")
        ? ["Controllers prefer an available control opportunity before damage, using current conditions and initiative. Future choices, movement and reaction opportunities are not predicted"] : []),
      ...(actors.some(actor => actor.actions.some(action => action.area))
        ? ["Area choices use living recipients, current typed defenses and expected hostile damage capped at HP plus temporary HP, minus uncapped friendly damage. Ties conserve limited actions. Scores use normal attack odds and prepared save odds, without conditional roll modifiers, defensive resources or future turns"] : []),
      ...(actors.some(actor => actor.actions.some(action => action.cleave))
        ? ["Cleave uses declared stationary reach and adjacency, with target-damage reactions before the extra attack. The existing targeting policy chooses among eligible second targets"] : []),
      ...(actors.some(actor => actor.preparedInitiative) ? ["Initiative ties use declared roster order"] : []),
      "Combat ends when a side has no conscious members", "Effects expire at the source's declared future turn start, or the target's next turn end by default",
      "Aura access is declared for each target turn, without movement or geometry simulation. Success immunity lasts this encounter, below 24 hours",
      ...(actors.some(actor => actor.actions.some(action => action.kind === "parry"))
        ? ["Parry assumes visible attackers unless its defender is blinded. Invisibility, cover and changing sight lines are not simulated"] : []),
      "Hit-triggered AC reactions spend only when the known attack total can be prevented", "No death saves or attacks on unconscious targets",
      ...(actors.some(actor => actor.actions.some(action => action.kind === "save" && action.damageParts)) && saveRounding === "per-type" ? ["Mixed save damage rounds each type before resistance and vulnerability. Native system rounding is not modeled by this path"] : []),
      ...(saveRounding !== "per-type" ? [`Saving-throw arithmetic uses ${saveRounding}. Other native modifiers and attack rounding remain outside this profile`] : []),
      ...(actors.some(actor => actor.fearContext) ? ["Fear uses declared stationary lines of sight. No movement, ability checks or social interactions are simulated"] : []),
      ...(actors.some(actor => actor.deathRule) ? ["Instant death uses declared character/monster rules. Undeclared actors retain historical knockout-only treatment. No revival or death saves"] : []),
      ...(targetRotations.size ? ["Distributed attempts rotate across eligible targets from a separately seeded starting position. Buffs use a separate rotation and healing prioritizes wounds"] : []),
      ...(Object.keys(targeting).length ? [`Targeting by side: ${sides.map(side => `${side}=${targetPolicy(side)}`).join(", ")}`] : [])] };
}
