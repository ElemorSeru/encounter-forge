import { rollD20, rollDamage, rollOutcome } from "./probability.mjs";
import { conditionImmune } from "./combat-conditions.mjs";

export const incapacitated = actor => actor.conditions.some(effect => ["stunned", "incapacitated"].includes(effect.name));

export function combatAttackState(event) {
  const states = new Map();
  let turn = 0, owner;
  function beginTurn(actor, identity) {
    turn = identity;
    owner = actor.id;
    if (actor.recklessAttack) states.set(actor.id, { active: false, decided: false, frenzy: false, spent: false });
  }
  function advantage(source, action, target) {
    const state = states.get(source.id);
    if (source.id === owner && state && !state.decided) {
      state.decided = true;
      state.active = source.recklessAttack.policy === "always";
      state.frenzy = state.active && !!source.rage?.frenzy && !!source.rageState;
      event({ event: "reckless-choice", turn, source: source.id, active: state.active });
    }
    const outgoing = !!state?.active && action.attackProfile.ability === "str";
    const incoming = !!states.get(target.id)?.active;
    if (source.recklessAttack || target.recklessAttack) {
      event({ event: "attack-state", turn, turnOwner: owner, source: source.id, action: action.id, target: target.id,
        attackProfile: action.attackProfile && { ...action.attackProfile }, recklessOutgoing: outgoing, recklessIncoming: incoming });
    }
    return outgoing || incoming;
  }
  function frenzy(source, action, target) {
    const state = states.get(source.id), profile = action.attackProfile;
    if (!source.rage?.frenzy || source.id !== owner || !state?.frenzy || state.spent || !source.rageState
      || profile.ability !== "str" || profile.source === "spell") return 0;
    state.spent = true;
    const dice = source.rage.level >= 16 ? 4 : source.rage.level >= 9 ? 3 : 2;
    event({ event: "frenzy", turn, source: source.id, action: action.id, target: target.id, dice });
    return dice;
  }
  return { beginTurn, advantage, frenzy };
}

export function resetRelentlessRage(actor, rest) {
  if (!["short", "long"].includes(rest)) throw new Error("Relentless Rage resets only after a short or long rest");
  if (actor.dead || (actor.currentHP ?? actor.hp) < 1) throw new Error("A rest requires a living creature with at least one Hit Point");
  const reset = structuredClone(actor);
  if (reset.relentlessRage) reset.relentlessRage.uses = 0;
  return reset;
}

export function canCast(actor, action, casts = actor.castThisTurn) {
  if (actor.rageState && (action.spell || action.concentration || action.requiresConcentration)) return false;
  if (!action.spell) return true;
  if (actor.edition === "2024") return !action.spell.slot || !casts.some(cast => cast.slot);
  if (action.activation === "bonus") return casts.every(cast => cast.level === 0 && cast.activation === "action");
  return !casts.some(cast => cast.activation === "bonus") || (action.spell.level === 0 && (action.activation || "action") === "action");
}

export function combatEffects(roster, rng, metrics, spend, event) {
  const auraImmunity = new Set();
  function endRage(actor, reason) {
    if (!actor.rageState) return;
    actor.rageState = null;
    event({ event: "rage-end", source: actor.id, clock: actor.clock, reason });
  }
  const persistent = actor => actor.rage?.level >= 15;
  function checkRage(actor) {
    if (actor.hp <= 0 || actor.conditions.some(effect => effect.name === "unconscious")
      || (incapacitated(actor) && !persistent(actor))) endRage(actor, "incapacitated");
    else if (actor.rage?.heavyArmor) endRage(actor, "heavy-armor");
  }
  function rageUsable(actor, action) {
    if (action.kind !== "rage") return true;
    if (actor.rage.heavyArmor) return false;
    return action.rageMode === "start" ? !actor.rageState
      : !persistent(actor) && !!actor.rageState && actor.clock > actor.rageState.started && actor.rageState.expires <= actor.clock;
  }
  function extendRage(actor, target, reason) {
    const state = actor.rageState;
    if (!state || actor.clock <= state.started || (target && target.side === actor.side)) return;
    const expires = actor.clock + 1;
    if (expires <= state.expires) return;
    state.expires = expires;
    event({ event: "rage-extend", source: actor.id, clock: actor.clock, expires, reason });
  }
  function rage(actor, action) {
    if (action.rageMode === "extend") { extendRage(actor, null, "bonus"); return; }
    end(actor, "rage");
    actor.rageState = { started: actor.clock, expires: actor.clock + 1, maximum: actor.clock + 100 };
    if (actor.rage.mindless) actor.conditions = actor.conditions.filter(effect => !["charmed", "frightened"].includes(effect.name));
    event({ event: "rage-start", source: actor.id, clock: actor.clock, ...actor.rageState });
  }
  function defenses(actor) {
    return actor.rageState ? { ...actor, resistances: [...new Set([...(actor.resistances || []), "bludgeoning", "piercing", "slashing"])] } : actor;
  }
  function rageAttack(actor, action, frenzy = 0) {
    if (!actor.rageState || action.kind !== "attack" || action.attackProfile.ability !== "str"
      || action.attackProfile.source === "spell") return action;
    const bonus = actor.rage.level >= 16 ? 4 : actor.rage.level >= 9 ? 3 : 2;
    const extra = frenzy ? `${bonus}+${frenzy}d6` : bonus;
    if (!action.damageParts) return { ...action, damage: `${action.damage}+${extra}` };
    return { ...action, damageParts: action.damageParts.map((part, index) => index === action.attackProfile.damagePart
      ? { ...part, damage: `${part.damage}+${extra}` } : part) };
  }
  function end(actor, reason) {
    if (!actor.concentration) return;
    event({ event: "concentration-end", source: actor.id, reason });
    if (reason === "damage" || reason === "incapacitated") metrics[actor.side].concentrationBroken++;
    actor.concentration = null;
    for (const target of roster) {
      target.buffs = target.buffs.filter(effect => !(effect.source === actor.id && effect.concentration));
      target.conditions = target.conditions.filter(effect => !(effect.source === actor.id && effect.concentration));
    }
  }
  function start(actor, action) {
    if (action.spell) actor.castThisTurn.push({ ...action.spell, activation: action.activation || "action" });
    if (action.activation === "reaction") {
      actor.reactionReady = false;
      metrics[actor.side].reactions++;
    }
    if (action.concentration) {
      end(actor, "replacement");
      actor.concentration = { id: action.id, expires: actor.clock + action.duration };
    }
  }
  function add(source, target, action) {
    if (action.concentration && source.concentration?.id !== action.id) return;
    if (action.condition && conditionImmune(target, action.condition)) return;
    const effect = { ...action.effect, id: action.id, source: source.id, concentration: !!action.concentration,
      expires: action.duration ? source.clock + action.duration : null };
    if (action.kind === "buff") {
      target.buffs = target.buffs.filter(row => row.id !== action.id || row.source !== source.id);
      target.buffs.push(effect);
    } else {
      target.conditions = target.conditions.filter(row => row.id !== action.id || row.source !== source.id || row.name !== action.condition);
      target.conditions.push({ ...effect, name: action.condition, dc: action.dc, save: action.save,
        repeatSave: !!action.repeatSave, endsOnDamage: !!action.endsOnDamage,
        targetPhase: action.conditionExpiry === "target-next-start" ? "start" : undefined,
        targetExpires: action.duration ? null : target.clock + 1 });
      if (incapacitated(target)) end(target, "incapacitated");
      checkRage(target);
    }
  }
  function bonus(actor, field) {
    const grouped = new Map();
    for (const effect of actor.buffs) {
      if (!effect[field]) continue;
      const value = field === "acBonus" ? effect[field] : 1;
      grouped.set(effect.id, Math.max(grouped.get(effect.id) || 0, value));
    }
    return [...grouped.values()].reduce((sum, value) => sum + (field === "acBonus" ? value : rollDamage("1d4", rng)), 0);
  }
  function attack(actor, action, advantage, ac) {
    let modifier = action.bonusOutcomes ? rollOutcome(action.bonusOutcomes, rng) : action.bonus;
    const roll = rollD20(rng, advantage, (dice, value) => {
      modifier += bonus(actor, "attackDie");
      const critical = value >= (action.critical || 20) && value !== 1;
      if (!critical && (value === 1 || value + modifier < ac) && actor.inspiration
        && actor.resources[actor.inspiration.resource] > 0) {
        spend(actor, actor.inspiration.resource);
        event({ event: "inspiration-reroll", source: actor.id, action: action.id, dice });
        return dice.indexOf(Math.min(...dice));
      }
      return null;
    });
    return { roll, total: roll + modifier };
  }
  function save(actor, ability, dc, advantage = 0, condition) {
    if (["str", "dex"].includes(ability)
      && (actor.hp <= 0 || actor.conditions.some(effect => effect.name === "stunned"))) return true;
    const prepared = actor.preparedSaves?.[ability];
    const disadvantage = advantage < 0 || prepared?.advantage < 0 || (ability === "dex" && actor.conditions.some(effect => effect.name === "restrained"));
    const applied = Array.isArray(condition) ? condition : [condition];
    const mode = Number(advantage > 0 || prepared?.advantage > 0 || (ability === "str" && !!actor.rageState)
      || (ability === "dex" && actor.dangerSense && !incapacitated(actor))
      || applied.some(name => actor.conditionSaveAdvantages?.includes(name))) - Number(disadvantage);
    let modifier = prepared ? rollOutcome(prepared.bonus, rng) : actor.saves?.[ability] || 0;
    const roll = rollD20(rng, mode, (dice, value) => {
      modifier += bonus(actor, "saveDie");
      if (value + modifier < dc && actor.saveReroll && actor.resources[actor.saveReroll.resource] > 0) {
        spend(actor, actor.saveReroll.resource);
        modifier += actor.saveReroll.bonus || 0;
        return dice.indexOf(Math.min(...dice));
      }
      return null;
    }, prepared);
    const feature = actor.saveBonus, needed = dc - roll - modifier;
    if (feature && actor.resources[feature.resource] > 0
      && (feature.policy === "low-roll" ? roll <= feature.threshold : needed > 0 && needed <= 10)) {
      spend(actor, feature.resource);
      const value = rollDamage(feature.die, rng);
      modifier += value;
      event({ event: "save-bonus", source: actor.id, ability, roll, bonus: value, policy: feature.policy });
    }
    return roll + modifier < dc;
  }
  function survive(actor, remaining, hpDamage) {
    if (remaining > 0 || actor.hp <= 0 || !actor.deathRule) return remaining;
    if (actor.deathRule === "monster" || hpDamage - actor.hp >= actor.maxHP) {
      actor.dead = true;
      event({ event: "death", source: actor.id, reason: actor.deathRule === "monster" ? "zero-hp" : "massive-damage" });
      return 0;
    }
    const feature = actor.relentlessRage;
    if (!feature || feature.policy !== "always" || !actor.rageState || incapacitated(actor)) return 0;
    const dc = 10 + 5 * feature.uses;
    feature.uses++;
    const failed = save(actor, "con", dc), hp = failed ? 0 : Math.min(actor.maxHP, 2 * feature.level);
    const totals = metrics[actor.side];
    totals.relentlessChecks = (totals.relentlessChecks || 0) + 1;
    if (!failed) {
      totals.healing += hp;
      totals.relentlessRecovery = (totals.relentlessRecovery || 0) + hp;
    }
    event({ event: "relentless-save", source: actor.id, dc, failed, hp, uses: feature.uses });
    return hp;
  }
  function knockouts(source, targets, round) {
    for (const target of targets) for (const actor of roster) {
      const drain = actor.knockoutHealing;
      if (drain && actor.hp > 0 && !actor.dead && target !== actor && (source === actor || drain.nearby.includes(target.id))) {
        const healed = Math.min(drain.amount, actor.maxHP - actor.hp);
        actor.hp += healed;
        metrics[actor.side].healing += healed;
        event({ event: "knockout-healing", round, source: actor.id, target: target.id, healed, hp: actor.hp });
      }
    }
    for (const target of targets) for (const actor of roster) {
      const feature = actor.onEnemyKnockout;
      if (!feature || actor.dead || target.side === actor.side || (source !== actor && !feature.nearby.includes(target.id))) continue;
      const temporary = Math.max(actor.tempHP, feature.amount), gained = temporary - actor.tempHP;
      actor.tempHP = temporary;
      metrics[actor.side].temporaryHPGranted = (metrics[actor.side].temporaryHPGranted || 0) + gained;
      event({ event: "knockout-temporary-hp", round, source: actor.id, target: target.id, killer: source.id, gained, tempHP: temporary });
    }
  }
  function damage(actor, amount) {
    checkRage(actor);
    if (amount > 0) actor.conditions = actor.conditions.filter(effect => !effect.endsOnDamage);
    if (!actor.concentration) return;
    if (actor.hp <= 0 || incapacitated(actor)) { end(actor, "incapacitated"); return; }
    if (amount <= 0) return;
    const dc = Math.min(actor.edition === "2024" ? 30 : Infinity, Math.max(10, Math.floor(amount / 2)));
    metrics[actor.side].concentrationChecks++;
    const failed = save(actor, "con", dc, actor.concentrationAdvantage || 0);
    event({ event: "concentration-save", source: actor.id, dc, failed });
    if (failed) end(actor, "damage");
  }
  function turnStart(actor) {
    checkRage(actor);
    if (actor.rageState?.maximum <= actor.clock) endRage(actor, "maximum");
    actor.conditions = actor.conditions.filter(effect => effect.targetPhase !== "start" || effect.targetExpires > actor.clock);
    actor.reactionReady = true;
    if (actor.inspiration?.refresh && !actor.resources[actor.inspiration.resource]) actor.resources[actor.inspiration.resource] = 1;
    if (actor.concentration?.expires <= actor.clock) end(actor, "duration");
    for (const target of roster) {
      const keep = effect => effect.source !== actor.id || effect.expires === null || effect.expires > actor.clock;
      target.buffs = target.buffs.filter(keep);
      target.conditions = target.conditions.filter(keep);
    }
  }
  function turnEnd(actor) {
    checkRage(actor);
    if (actor.dead) return;
    if (actor.rageState?.expires <= actor.clock && !persistent(actor)) endRage(actor, "duration");
    actor.conditions = actor.conditions.filter(effect => {
      if (effect.targetPhase !== "start" && effect.targetExpires !== null && effect.targetExpires <= actor.clock) return false;
      return !effect.repeatSave || save(actor, effect.save, effect.dc, 0, effect.name);
    });
  }
  function auras(target, round) {
    for (const source of roster) for (const aura of source.auras || []) {
      const key = JSON.stringify([source.id, aura.id, target.id]);
      if (source.hp <= 0 || target.conditionImmunities?.includes(aura.condition) || auraImmunity.has(key)
        || !aura.targets.some(row => row.id === target.id && row.rounds.includes(round))) continue;
      extendRage(source, target, "save");
      const failed = save(target, aura.save, aura.dc, 0, aura.condition);
      if (failed) {
        target.conditions = target.conditions.filter(effect => !(effect.aura && effect.id === aura.id && effect.source === source.id));
        target.conditions.push({ id: aura.id, source: source.id, name: aura.condition, aura: true,
          expires: null, targetExpires: target.clock + 1, targetPhase: "start" });
      } else auraImmunity.add(key);
      event({ event: "aura-save", round, source: source.id, action: aura.id, target: target.id, failed });
    }
  }
  return { start, add, bonus, attack, save, damage, survive, knockouts, turnStart, turnEnd, auras, rageUsable, rage, extendRage, defenses, rageAttack };
}
