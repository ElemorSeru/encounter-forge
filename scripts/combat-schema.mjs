import { parseDamage } from "./probability.mjs";
import { damageTypes } from "./damage-parts.mjs";

const conditions = new Set(["stunned", "incapacitated", "poisoned", "restrained", "blinded", "charmed", "frightened"]);
const abilities = new Set(["str", "dex", "con", "int", "wis", "cha"]);
const activations = new Set(["action", "bonus", "legendary", "reaction", "lair", "hazard"]);
const actorFields = new Set(["id", "side", "minion", "hp", "ac", "initiative", "actions", "routines", "saves", "preparedSaves", "regeneration", "legendary",
  "unsupported", "immunities", "resistances", "conditionImmunities", "resources", "saveReroll", "edition", "concentrationAdvantage",
  "initiativeAdvantage", "inspiration", "conditionSaveAdvantages", "currentHP", "tempHP", "auras", "healingFeatures", "nonmagicalAttackResistances", "preventZeroHP", "reactionReady", "vulnerabilities", "bonusTiming", "onEnemyKnockout", "knockoutHealing", "saveBonus", "studiedAttacks", "recklessAttack", "rage", "dangerSense", "retaliation", "deathRule", "dead", "relentlessRage", "fearContext", "preparedInitiative", "routinePreference", "shift", "lastStand", "joins"]);
const actionFields = new Set(["id", "kind", "activation", "damage", "damageType", "bonus", "advantage", "critical", "dc", "save", "onSave",
  "condition", "targets", "recharge", "cost", "uses", "resource", "when", "self", "effect", "concentration", "duration",
  "requiresConcentration", "repeatSave", "endsOnDamage", "trigger", "spell", "onMiss", "strikes", "firstDamageBonus", "woundedDamage",
  "excludeSelf", "healingPool", "healingCap", "sharedHealing", "targetHPFractionAtMost", "magical", "conditions", "targetIds", "requiresSight", "onHit", "damageThreshold", "damageParts", "transferMark", "attackProfile", "rageMode", "bonusOutcomes", "consumption", "attackType", "cleave", "area", "targetGroups", "once", "afterShift", "reach"]);

function validateWhen(when) {
  for (const [key, value] of Object.entries(when || {})) {
    if (key === "minRound" && Number.isInteger(value) && value >= 1) continue;
    if (key === "hpFractionAtMost" && Number.isFinite(value) && value >= 0 && value <= 1) continue;
    if (key === "notConcentrating" && typeof value === "boolean") continue;
    throw new Error(`Unsupported decision rule ${key}`);
  }
}

export function validateCombatants(actors) {
  const ids = new Set();
  const parrySides = new Set(actors.filter(actor => actor.actions.some(action => action.kind === "parry")).map(actor => actor.side));
  const fear = actors.some(actor => actor.actions.some(action => action.condition === "frightened"
    || action.conditions?.includes("frightened") || action.onHit?.conditions?.includes("frightened")));
  for (const actor of actors) {
    if (actor.vulnerabilities !== undefined && (!Array.isArray(actor.vulnerabilities)
      || actor.vulnerabilities.some(type => !damageTypes.has(type)))) throw new Error("Unsupported vulnerability");
    const values = actor.nonmagicalAttackResistances ?? [];
    if (!Array.isArray(values) || values.some(type => typeof type !== "string" || !type || ["healing", "temphp", "maximum"].includes(type))) {
      throw new Error("Unsupported conditional resistance");
    }
    const protectedTypes = actor.preventZeroHP ?? [];
    if (!Array.isArray(protectedTypes) || protectedTypes.some(type => typeof type !== "string" || !type || ["healing", "temphp", "maximum"].includes(type))) {
      throw new Error("Unsupported HP floor");
    }
  }
  for (const actor of actors) {
    for (const field of Object.keys(actor)) if (!actorFields.has(field)) throw new Error(`Unsupported combatant field ${field}`);
    if (!actor.id || ids.has(actor.id)) throw new Error("Combatants need unique IDs");
    ids.add(actor.id);
    if (actor.edition !== undefined && !["2014", "2024"].includes(actor.edition)) throw new Error("Unsupported rules edition");
    const mob = actor.minion?.memberHP;
    if (actor.minion !== undefined && (actor.side !== "enemy" || !actor.minion || typeof actor.minion.kind !== "string" || !actor.minion.kind
      || Object.keys(actor.minion).some(key => !["kind", "memberHP"].includes(key))
      || (mob === undefined ? actor.hp !== 1 : !Number.isInteger(mob) || mob < 1 || !Number.isInteger(actor.hp) || actor.hp % mob || actor.hp < mob || actor.hp > mob * 20))) {
      throw new Error("Invalid minion");
    }
    if (actor.deathRule !== undefined && !["character", "monster"].includes(actor.deathRule)) throw new Error("Unknown death rule");
    if (actor.dead !== undefined && (typeof actor.dead !== "boolean" || !actor.deathRule
      || (actor.dead && actor.currentHP !== 0)
      || (!actor.dead && actor.deathRule === "monster" && actor.currentHP === 0))) throw new Error("Invalid initial dead state");
    if (actor.relentlessRage !== undefined) {
      const feature = actor.relentlessRage;
      if (actor.edition !== "2024" || actor.deathRule !== "character" || !feature || Object.getPrototypeOf(feature) !== Object.prototype
        || Object.keys(feature).some(key => !["level", "uses", "policy"].includes(key)) || !actor.rage
        || !Number.isInteger(feature.level) || feature.level < 11 || feature.level !== actor.rage.level
        || !Number.isInteger(feature.uses) || feature.uses < 0 || feature.uses > 1000000
        || !["always", "never"].includes(feature.policy)) throw new Error("Unsupported Relentless Rage declaration");
    }
    if (fear || actor.fearContext !== undefined) {
      const context = actor.fearContext;
      if (!context || Object.getPrototypeOf(context) !== Object.prototype || context.stationary !== true
        || Object.keys(context).some(key => !["stationary", "lineOfSight"].includes(key)) || !Array.isArray(context.lineOfSight)
        || new Set(context.lineOfSight).size !== context.lineOfSight.length
        || context.lineOfSight.some(id => !actors.some(other => other !== actor && other.id === id))) {
        throw new Error("Fear trials need stationary actors and declared source lines of sight");
      }
    }
    if (actor.rage !== undefined) {
      const feature = actor.rage;
      if (actor.edition !== "2024" || !feature || Object.getPrototypeOf(feature) !== Object.prototype
        || Object.keys(feature).some(key => !["level", "resource", "heavyArmor", "frenzy", "mindless"].includes(key))
        || !Number.isInteger(feature.level) || feature.level < 1 || feature.level > 17 || typeof feature.heavyArmor !== "boolean"
        || (feature.frenzy !== undefined && (typeof feature.frenzy !== "boolean"
          || (feature.frenzy && (feature.level < 3 || !actor.recklessAttack))))
        || (feature.mindless !== undefined && (typeof feature.mindless !== "boolean" || (feature.mindless && feature.level < 6)))
        || typeof feature.resource !== "string" || !feature.resource || !Object.hasOwn(actor.resources || {}, feature.resource)
        || actor.resources[feature.resource] > (feature.level >= 17 ? 6 : feature.level >= 12 ? 5 : feature.level >= 6 ? 4 : feature.level >= 3 ? 3 : 2)
        || (actor.recklessAttack && actor.recklessAttack.level !== feature.level)) throw new Error("Unsupported Rage declaration");
    }
    if (actor.retaliation !== undefined) {
      const feature = actor.retaliation;
      if (actor.edition !== "2024" || !feature || Object.getPrototypeOf(feature) !== Object.prototype
        || Object.keys(feature).some(key => !["level", "nearby"].includes(key)) || !Number.isInteger(feature.level)
        || feature.level < 10 || feature.level > 20 || !Array.isArray(feature.nearby)
        || new Set(feature.nearby).size !== feature.nearby.length
        || feature.nearby.some(id => !actors.some(target => target.id === id && target !== actor))
        || [actor.rage, actor.recklessAttack, actor.dangerSense].some(other => other && other.level !== feature.level)) {
        throw new Error("Unsupported Retaliation declaration");
      }
    }
    if (actor.dangerSense !== undefined) {
      const feature = actor.dangerSense;
      if (actor.edition !== "2024" || !feature || Object.getPrototypeOf(feature) !== Object.prototype
        || Object.keys(feature).some(key => key !== "level") || !Number.isInteger(feature.level) || feature.level < 2 || feature.level > 20
        || (actor.rage && actor.rage.level !== feature.level) || (actor.recklessAttack && actor.recklessAttack.level !== feature.level)) {
        throw new Error("Unsupported Danger Sense declaration");
      }
    }
    if (actor.recklessAttack !== undefined) {
      const feature = actor.recklessAttack;
      if (actor.edition !== "2024" || !feature || Object.getPrototypeOf(feature) !== Object.prototype
        || Object.keys(feature).some(key => !["level", "policy"].includes(key))
        || !Number.isInteger(feature.level) || feature.level < 2 || feature.level > 20
        || !["always", "never"].includes(feature.policy)) throw new Error("Unsupported Reckless Attack policy");
    }
    if (actor.preparedInitiative !== undefined) {
      const prepared = actor.preparedInitiative;
      if (!prepared || Object.getPrototypeOf(prepared) !== Object.prototype || actor.initiative !== undefined || actor.initiativeAdvantage !== undefined) {
        throw new Error("Ambiguous prepared initiative");
      }
      if (Object.hasOwn(prepared, "fixed")) {
        if (Object.keys(prepared).length !== 1 || !Number.isFinite(prepared.fixed)) throw new Error("Invalid fixed initiative");
      } else {
        if (Object.keys(prepared).some(key => !["bonus", "advantage", "rerollOne", "minimum", "maximum"].includes(key))
          || ![-1, 0, 1].includes(prepared.advantage) || typeof prepared.rerollOne !== "boolean"
          || !Number.isInteger(prepared.minimum) || !Number.isInteger(prepared.maximum) || prepared.minimum < 1 || prepared.maximum > 20
          || prepared.minimum > prepared.maximum || !Array.isArray(prepared.bonus) || !prepared.bonus.length || prepared.bonus.length > 2048) {
          throw new Error("Invalid prepared initiative");
        }
        const values = new Set(); let mass = 0;
        for (const row of prepared.bonus) {
          if (!row || Object.getPrototypeOf(row) !== Object.prototype || Object.keys(row).some(key => !["value", "chance"].includes(key))
            || !Number.isFinite(row.value) || Math.abs(row.value) > 100000 || !Number.isFinite(row.chance) || row.chance <= 0
            || row.chance > 1 + 1e-12 || values.has(row.value)) throw new Error("Invalid initiative bonus outcome");
          values.add(row.value); mass += row.chance;
        }
        if (Math.abs(mass - 1) > 1e-8) throw new Error("Initiative bonus probabilities don't sum to one");
      }
    }
    if (actor.concentrationAdvantage !== undefined && ![-1, 0, 1].includes(actor.concentrationAdvantage)) throw new Error("Invalid concentration advantage");
    if (actor.initiativeAdvantage !== undefined && ![-1, 0, 1].includes(actor.initiativeAdvantage)) throw new Error("Invalid initiative advantage");
    if (actor.conditionSaveAdvantages !== undefined && (!Array.isArray(actor.conditionSaveAdvantages)
      || actor.conditionSaveAdvantages.some(name => !conditions.has(name)))) throw new Error("Unsupported condition save advantage");
    if (![actor.hp, actor.ac, actor.initiative || 0].every(Number.isFinite) || actor.hp <= 0) throw new Error(`Invalid combatant ${actor.id}`);
    if (actor.currentHP !== undefined && (!Number.isFinite(actor.currentHP) || actor.currentHP < 0 || actor.currentHP > actor.hp)) throw new Error("Invalid current HP");
    if (actor.reactionReady !== undefined && typeof actor.reactionReady !== "boolean") throw new Error("Invalid initial reaction readiness");
    if (actor.bonusTiming !== undefined && !["before", "after"].includes(actor.bonusTiming)) {
      const timing = actor.bonusTiming;
      if (!timing || Object.getPrototypeOf(timing) !== Object.prototype || Object.keys(timing).length !== 1
        || !Number.isInteger(timing.afterAttacks) || timing.afterAttacks < 1 || timing.afterAttacks > 20) {
        throw new Error("Invalid bonus action timing");
      }
    }
    if (actor.tempHP !== undefined && (!Number.isFinite(actor.tempHP) || actor.tempHP < 0)) throw new Error("Invalid temporary HP");
    if (actor.healingFeatures !== undefined && (actor.edition !== "2024" || !actor.healingFeatures || Array.isArray(actor.healingFeatures)
      || typeof actor.healingFeatures !== "object" || !Object.keys(actor.healingFeatures).length
      || Object.entries(actor.healingFeatures).some(([key, value]) => !["discipleOfLife", "blessedHealer", "supremeHealing"].includes(key)
        || typeof value !== "boolean"))) throw new Error("Unsupported healing features");
    if (actor.unsupported?.length) throw new Error(`Unsupported mechanics on ${actor.id}: ${actor.unsupported.join(", ")}`);
    const auraIds = new Set();
    if (actor.auras !== undefined && !Array.isArray(actor.auras)) throw new Error("Invalid aura list");
    for (const aura of actor.auras || []) {
      if (!aura.id || auraIds.has(aura.id) || aura.condition !== "poisoned" || aura.save !== "con"
        || !Number.isFinite(aura.dc) || aura.successImmunity !== true
        || Object.keys(aura).some(key => !["id", "condition", "save", "dc", "successImmunity", "targets"].includes(key))) throw new Error("Unsupported aura");
      auraIds.add(aura.id);
      if (!Array.isArray(aura.targets)) throw new Error("Aura needs explicit target access");
      const targets = new Set();
      for (const target of aura.targets) {
        if (!actors.some(row => row.id === target.id) || targets.has(target.id) || !Array.isArray(target.rounds)
          || target.rounds.some(round => !Number.isInteger(round) || round < 1 || round > 1000)
          || new Set(target.rounds).size !== target.rounds.length
          || Object.keys(target).some(key => !["id", "rounds"].includes(key))) throw new Error("Invalid aura target access");
        targets.add(target.id);
      }
    }
    for (const [ability, bonus] of Object.entries(actor.saves || {})) {
      if (!abilities.has(ability) || !Number.isFinite(bonus)) throw new Error("Invalid saving throw data");
    }
    if (actor.preparedSaves !== undefined) {
      if (!actor.preparedSaves || Object.getPrototypeOf(actor.preparedSaves) !== Object.prototype
        || !Object.keys(actor.preparedSaves).length) throw new Error("Invalid prepared saving throws");
      for (const [ability, profile] of Object.entries(actor.preparedSaves)) {
        if (!abilities.has(ability) || Object.hasOwn(actor.saves || {}, ability) || !profile
          || Object.getPrototypeOf(profile) !== Object.prototype
          || Object.keys(profile).some(key => !["bonus", "advantage", "rerollOne", "minimum", "maximum"].includes(key))
          || ![-1, 0, 1].includes(profile.advantage) || typeof profile.rerollOne !== "boolean"
          || !Number.isInteger(profile.minimum) || !Number.isInteger(profile.maximum)
          || profile.minimum < 1 || profile.maximum > 20 || profile.minimum > profile.maximum
          || !Array.isArray(profile.bonus) || !profile.bonus.length || profile.bonus.length > 2048
          || (profile.rerollOne && actor.saveReroll)) throw new Error("Unsupported prepared saving throw");
        let mass = 0;
        const seen = new Set();
        for (const row of profile.bonus) {
          if (!row || Object.getPrototypeOf(row) !== Object.prototype || Object.keys(row).some(key => !["value", "chance"].includes(key))
            || !Number.isFinite(row.value) || Math.abs(row.value) > 100000 || !Number.isFinite(row.chance)
            || row.chance <= 0 || row.chance > 1 + 1e-12 || seen.has(row.value)) throw new Error("Invalid prepared save outcome");
          seen.add(row.value); mass += row.chance;
        }
        if (Math.abs(mass - 1) > 1e-8) throw new Error("Prepared save probabilities don't sum to one");
      }
    }
    if (actor.regeneration) {
      for (const source of [].concat(actor.regeneration)) {
        if (!source || !Number.isFinite(source.amount) || source.amount < 0 || ![undefined, true].includes(source.belowHalf)) throw new Error("Invalid regeneration");
        if (Object.keys(source).some(k => !["amount", "stoppedBy", "belowHalf"].includes(k))) throw new Error("Unsupported regeneration rule");
      }
    }
    if (actor.studiedAttacks !== undefined && (actor.edition !== "2024" || actor.studiedAttacks !== true)) throw new Error("Unsupported Studied Attacks declaration");
    if (actor.lastStand !== undefined && actor.lastStand !== true) throw new Error("Unsupported Last Stand");
    if (actor.joins !== undefined) {
      const { source, stage } = actor.joins ?? {}, caller = actors.find(other => other.id === source && other !== actor);
      if (!actor.joins || Object.getPrototypeOf(actor.joins) !== Object.prototype || Object.keys(actor.joins).some(key => !["source", "stage"].includes(key))
        || !caller || caller.side !== actor.side || !Number.isInteger(stage) || stage < 1 || stage > (caller.shift?.at?.length ?? 0)) throw new Error("Unsupported summon");
    }
    if (actor.actions?.some?.(action => action.afterShift !== undefined && (action.afterShift !== true || !actor.shift))) throw new Error("Unsupported Solo Boss shift option");
    if (actor.shift !== undefined) {
      const shift = actor.shift, count = key => shift[key] === undefined || (Number.isInteger(shift[key]) && shift[key] > 0);
      if (!shift || Object.getPrototypeOf(shift) !== Object.prototype || !["overdrive", "molt", "wrath", "frenzy", "mindFracture", "deadRise", "rally", "hellfire", "surge", "mirrorSplit"].includes(shift.kind)
        || Object.keys(shift).some(key => !["kind", "at", "ac", "legendary", "attacks", "temp", "recharge", "option", "widen", "hazard", "doubles"].includes(key))
        || ["option", "widen", "hazard"].some(key => shift[key] !== undefined && !actor.actions?.some?.(action => action.id === shift[key] && action.afterShift === true))
        || !Array.isArray(shift.at) || !shift.at.length || shift.at.some((at, i) => !(at > 0 && at < 1) || (i && at >= shift.at[i - 1]))
        || !["ac", "legendary", "attacks", "temp", "doubles"].every(count) || ![undefined, true].includes(shift.recharge)) throw new Error("Unsupported Solo Boss shift");
    }
    if (actor.knockoutHealing !== undefined) {
      const feature = actor.knockoutHealing;
      if (!feature || Object.getPrototypeOf(feature) !== Object.prototype || Object.keys(feature).some(key => !["amount", "nearby"].includes(key))
        || !Number.isInteger(feature.amount) || feature.amount < 1 || !Array.isArray(feature.nearby) || new Set(feature.nearby).size !== feature.nearby.length
        || feature.nearby.some(id => id === actor.id || !actors.some(other => other.id === id))) throw new Error("Unsupported knockout healing");
    }
    if (actor.legendary !== undefined && (!Number.isInteger(actor.legendary) || actor.legendary < 0 || actor.legendary > 3)) throw new Error("Invalid legendary budget");
    if (actor.resources !== undefined && (!actor.resources || typeof actor.resources !== "object" || Array.isArray(actor.resources)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(actor.resources)))) throw new Error("Invalid resource pool");
    for (const value of Object.values(actor.resources || {})) if (!Number.isInteger(value) || value < 0) throw new Error("Invalid resource pool");
    const resourceKnown = key => key === undefined || Object.hasOwn(actor.resources || {}, key);
    if (actor.onEnemyKnockout !== undefined) {
      const feature = actor.onEnemyKnockout;
      if (actor.edition !== "2024" || !feature || Object.getPrototypeOf(feature) !== Object.prototype
        || Object.keys(feature).some(key => !["amount", "nearby"].includes(key)) || !Number.isInteger(feature.amount) || feature.amount < 1
        || !Array.isArray(feature.nearby) || new Set(feature.nearby).size !== feature.nearby.length
        || feature.nearby.some(id => !actors.some(target => target.id === id && target.side !== actor.side))) throw new Error("Unsupported knockout benefit");
    }
    if (actor.saveBonus !== undefined) {
      const feature = actor.saveBonus;
      if (actor.edition !== "2024" || !feature || Object.getPrototypeOf(feature) !== Object.prototype
        || Object.keys(feature).some(key => !["resource", "die", "policy", "threshold"].includes(key)) || feature.die !== "1d10"
        || !feature.resource || !resourceKnown(feature.resource) || !["recoverable-failure", "low-roll"].includes(feature.policy)
        || (feature.policy === "low-roll" ? !Number.isInteger(feature.threshold) || feature.threshold < 1 || feature.threshold > 20
          : feature.threshold !== undefined)) throw new Error("Unsupported saving-throw bonus");
    }
    if (actor.saveReroll && (!resourceKnown(actor.saveReroll.resource) || !actor.saveReroll.resource)) throw new Error("Unknown save reroll resource");
    if (actor.saveReroll && (Object.keys(actor.saveReroll).some(key => !["resource", "bonus"].includes(key))
      || !Number.isFinite(actor.saveReroll.bonus ?? 0))) throw new Error("Unsupported saving throw reroll");
    if (actor.inspiration && (actor.edition !== "2024" || !actor.inspiration.resource || !resourceKnown(actor.inspiration.resource)
      || actor.resources[actor.inspiration.resource] > 1 || actor.inspiration.policy !== "attack-miss"
      || typeof actor.inspiration.refresh !== "boolean"
      || Object.keys(actor.inspiration).some(key => !["resource", "refresh", "policy"].includes(key)))) throw new Error("Unsupported Heroic Inspiration policy");
    if (actor.routinePreference !== undefined && (actor.routinePreference !== "control" || actor.side !== "enemy"
      || !Array.isArray(actor.routines))) throw new Error("Invalid NPC routine preference");
    const actions = new Map();
    for (const action of actor.actions || []) {
      for (const field of Object.keys(action)) if (!actionFields.has(field)) throw new Error(`Unsupported action field ${field}`);
      if (action.attackType !== undefined && (action.kind !== "attack" || !["melee", "ranged"].includes(action.attackType)
        || (action.attackProfile && action.attackProfile.type !== action.attackType))) throw new Error("Invalid attack type");
      if (action.kind === "attack" && (parrySides.size > 1 || (parrySides.size === 1 && !parrySides.has(actor.side)))
        && !action.attackProfile && !action.attackType) throw new Error("Parry needs explicit opposing attack types");
      if (action.kind === "parry" && (action.activation !== "reaction" || action.trigger !== "hit" || action.requiresSight !== true
        || !Number.isSafeInteger(action.bonus) || action.bonus < 1
        || Object.keys(action).some(key => !["id", "kind", "activation", "trigger", "bonus", "requiresSight"].includes(key)))) {
        throw new Error("Invalid one-attack Parry reaction");
      }
      if (action.attackProfile !== undefined) {
        const profile = action.attackProfile;
        if (action.kind !== "attack" || !profile || Object.getPrototypeOf(profile) !== Object.prototype
          || Object.keys(profile).some(key => !["ability", "type", "source", "damagePart"].includes(key)) || !abilities.has(profile.ability)
          || !["melee", "ranged"].includes(profile.type) || !["weapon", "unarmed", "spell"].includes(profile.source)
          || (profile.source === "spell") !== !!action.spell || (profile.source === "unarmed" && profile.type !== "melee")) {
          throw new Error("Unsupported attack provenance");
        }
      }
      if ((actor.recklessAttack || actor.rage) && action.kind === "attack" && !action.attackProfile) throw new Error("Rage and Reckless Attack need explicit attack provenance");
      const component = action.attackProfile?.damagePart;
      if (component !== undefined && (!Number.isInteger(component) || component < 0 || !Array.isArray(action.damageParts)
        || component >= action.damageParts.length || action.damageParts[component]?.requiresMark
        || action.attackProfile.source === "spell")) throw new Error("Invalid weapon damage component");
      if (actor.rage && action.kind === "attack" && action.attackProfile.ability === "str" && action.attackProfile.source !== "spell"
        && (action.damageParts ? component === undefined : typeof action.damage !== "string" || !damageTypes.has(action.damageType))) {
        throw new Error("Rage needs an explicit weapon damage type or component");
      }
      if (action.cleave !== undefined) {
        const feature = action.cleave, forbidden = ["resource", "consumption", "uses", "recharge", "firstDamageBonus", "concentration", "spell"];
        if (actor.edition !== "2024" || action.kind !== "attack" || action.attackProfile?.type !== "melee"
          || action.attackProfile.source !== "weapon" || (action.targets ?? 1) !== 1 || action.targetIds !== undefined
          || forbidden.some(key => action[key] !== undefined) || (action.damageParts ? component === undefined : typeof action.damage !== "string")) {
          throw new Error("Cleave needs a repeatable 2024 melee weapon attack");
        }
        if (!feature || Object.getPrototypeOf(feature) !== Object.prototype
          || Object.keys(feature).some(key => !["modifier", "reachable", "adjacent"].includes(key))
          || !Number.isSafeInteger(feature.modifier) || feature.modifier < -5 || feature.modifier > 10
          || !Array.isArray(feature.reachable) || new Set(feature.reachable).size !== feature.reachable.length
          || feature.reachable.some(id => !actors.some(target => target.id === id && target.side !== actor.side))
          || !Array.isArray(feature.adjacent)) throw new Error("Invalid Cleave geometry or modifier");
        const pairs = new Set();
        for (const pair of feature.adjacent) {
          if (!Array.isArray(pair) || pair.length !== 2 || pair[0] === pair[1]
            || pair.some(id => !actors.some(target => target.id === id && target.side !== actor.side))) throw new Error("Invalid Cleave adjacency");
          const key = JSON.stringify([...pair].sort());
          if (pairs.has(key)) throw new Error("Duplicate Cleave adjacency");
          pairs.add(key);
        }
      }
      if (action.kind === "rage") {
        if (!actor.rage || action.activation !== "bonus" || !["start", "extend"].includes(action.rageMode)
          || Object.keys(action).some(key => !["id", "kind", "activation", "rageMode", "resource", "when"].includes(key))
          || (action.rageMode === "start" ? action.resource !== actor.rage.resource : action.resource !== undefined)) throw new Error("Invalid Rage action");
      } else if (action.rageMode !== undefined) throw new Error("Rage timing requires a Rage action");
      if (!resourceKnown(action.resource)) throw new Error("Unknown action resource");
      if (action.resource && action.uses !== undefined) throw new Error("Use one resource representation");
      if (action.consumption !== undefined) {
        const costs = action.consumption;
        if (!costs || Object.getPrototypeOf(costs) !== Object.prototype || !Object.keys(costs).length
          || action.resource !== undefined || action.uses !== undefined
          || Object.entries(costs).some(([key, amount]) => !key || !resourceKnown(key) || !Number.isSafeInteger(amount) || amount < 1)) {
          throw new Error("Invalid activity consumption");
        }
      }
      if (action.bonusOutcomes !== undefined) {
        if (action.kind !== "attack" || action.bonus !== undefined || !Array.isArray(action.bonusOutcomes)
          || !action.bonusOutcomes.length || action.bonusOutcomes.length > 2048) throw new Error("Invalid attack bonus distribution");
        const values = new Set(); let mass = 0;
        for (const row of action.bonusOutcomes) {
          if (!row || Object.getPrototypeOf(row) !== Object.prototype || Object.keys(row).some(key => !["value", "chance"].includes(key))
            || !Number.isFinite(row.value) || Math.abs(row.value) > 100000 || !Number.isFinite(row.chance)
            || row.chance <= 0 || row.chance > 1 + 1e-12 || values.has(row.value)) throw new Error("Invalid attack bonus outcome");
          values.add(row.value); mass += row.chance;
        }
        if (Math.abs(mass - 1) > 1e-8) throw new Error("Attack bonus probabilities don't sum to one");
      }
      if (action.self !== undefined && (typeof action.self !== "boolean" || !["heal", "buff"].includes(action.kind))) throw new Error("Unsupported self target");
      if (action.excludeSelf !== undefined && (typeof action.excludeSelf !== "boolean" || !["heal", "buff"].includes(action.kind)
        || (action.excludeSelf && action.self))) throw new Error("Unsupported other-creature target");
      if (action.healingCap !== undefined && (action.kind !== "heal" || !Number.isFinite(action.healingCap)
        || action.healingCap <= 0 || action.healingCap > 1)) throw new Error("Invalid healing cap");
      if (action.targetHPFractionAtMost !== undefined && (action.kind !== "heal" || !Number.isFinite(action.targetHPFractionAtMost)
        || action.targetHPFractionAtMost < 0 || action.targetHPFractionAtMost > 1)) throw new Error("Invalid healing target policy");
      for (const key of ["healingPool", "sharedHealing"]) if (action[key] !== undefined && (action.kind !== "heal"
        || typeof action[key] !== "boolean")) throw new Error("Invalid healing roll policy");
      if (action.healingPool && (parseDamage(action.damage).dice.length || parseDamage(action.damage).flat <= 0
        || action.spell || action.sharedHealing)) throw new Error("Healing pools require a fixed non-spell allocation");
      validateWhen(action.when);
      parseDamage(action.damage || "0");
      if (action.damageParts !== undefined) {
        if (!["attack", "save"].includes(action.kind) || !Array.isArray(action.damageParts) || !action.damageParts.length
          || action.damageParts.length > 20 || ["damage", "damageType", "woundedDamage", "onMiss", "firstDamageBonus"].some(key => action[key] !== undefined)) {
          throw new Error("Mixed damage needs one explicit component list without conditional damage fields");
        }
        for (const part of action.damageParts) {
          if (!part || Object.getPrototypeOf(part) !== Object.prototype || typeof part.damage !== "string" || !damageTypes.has(part.damageType)
            || Object.keys(part).some(key => !["damage", "damageType", "magical", "requiresMark"].includes(key))
            || (part.magical !== undefined && typeof part.magical !== "boolean") || (action.spell && part.magical === false)
            || (action.kind !== "attack" && part.requiresMark !== undefined)) {
            throw new Error("Unsupported damage component");
          }
          parseDamage(part.damage);
          if (action.kind === "attack" && !action.spell && (part.magical ?? action.magical) === undefined
            && actors.some(target => target.side !== actor.side && target.nonmagicalAttackResistances?.includes(part.damageType))) {
            throw new Error("Conditional resistance needs component magic provenance");
          }
        }
      }
      if (!action.id || actions.has(action.id)) throw new Error(`Duplicate action on ${actor.id}`);
      actions.set(action.id, action);
      if (!["attack", "save", "heal", "buff", "mark", "rage", "parry", "retort", "hazard"].includes(action.kind)) throw new Error(`Unsupported action ${action.kind}`);
      if ((action.kind === "hazard") !== (action.activation === "hazard") || (action.kind === "hazard" && (action.afterShift !== true || !/^\d+$/.test(action.damage ?? "")
        || !action.damageType || !Array.isArray(action.reach) || action.reach.some(id => !actors.some(row => row.id === id && row.side !== actor.side))))) throw new Error("Unsupported hazard");
      if (action.once !== undefined && (action.once !== true || action.activation !== "legendary")) throw new Error("Only a legendary option can be once a round");
      if (action.activation === "lair" && (action.kind !== "save" || !action.damage || action.cost !== undefined || action.recharge !== undefined
        || action.uses !== undefined || action.targetIds !== undefined)) throw new Error("A lair action is a save that deals damage");
      if (action.kind === "mark") {
        const allowed = new Set(["id", "kind", "activation", "requiresSight", "when", ...(action.transferMark !== undefined
          ? ["transferMark"] : ["concentration", "duration", "spell", "resource", "consumption"])]);
        if (Object.keys(action).some(key => !allowed.has(key)) || action.activation !== "bonus" || action.requiresSight !== true
          || (action.transferMark !== undefined ? typeof action.transferMark !== "string" || !action.transferMark
            : action.concentration !== true || !action.spell || action.spell.level < 1)) throw new Error("Unsupported target mark");
      } else if (action.transferMark !== undefined) throw new Error("Transfers require a mark action");
      if (!activations.has(action.activation || "action")) throw new Error(`Unsupported activation ${action.activation}`);
      if (action.condition && action.conditions !== undefined) throw new Error("Use one condition representation");
      const applied = action.conditions ?? (action.condition ? [action.condition] : []);
      if (!Array.isArray(applied) || (action.conditions !== undefined && !applied.length) || new Set(applied).size !== applied.length
        || applied.some(name => !conditions.has(name))) throw new Error("Unsupported conditions");
      if (applied.length && action.kind !== "save") throw new Error("Conditional attack riders need a separate resolver");
      if (action.onHit !== undefined) {
        const rider = action.onHit;
        if (action.kind !== "attack" || !rider || Object.getPrototypeOf(rider) !== Object.prototype
          || Object.keys(rider).some(key => !["save", "dc", "conditions", "expires"].includes(key))
          || !abilities.has(rider.save) || !Number.isFinite(rider.dc) || !Array.isArray(rider.conditions) || !rider.conditions.length
          || new Set(rider.conditions).size !== rider.conditions.length || rider.conditions.some(name => !conditions.has(name))
          || !["target-next-start", "target-next-end"].includes(rider.expires)) throw new Error("Unsupported on-hit save");
      }
      if (action.requiresSight !== undefined && typeof action.requiresSight !== "boolean") throw new Error("Invalid sight requirement");
      const retaliation = action.activation === "reaction" && action.trigger === "damage" && action.kind === "attack";
      if (retaliation && (!actor.retaliation || action.attackProfile?.type !== "melee"
        || !["weapon", "unarmed"].includes(action.attackProfile?.source) || (action.strikes ?? 1) !== 1
        || (action.targets ?? 1) !== 1 || action.targetIds !== undefined)) throw new Error("Invalid Retaliation attack");
      const damageReaction = action.activation === "reaction" && action.trigger === "attack-damage" && action.kind === "save";
      const counter = action.activation === "reaction" && ["melee-miss", "melee-hit", "heavy-hit"].includes(action.trigger);
      if (counter && (!(action.kind === "attack" || (action.kind === "retort" && action.trigger === "melee-hit"))
        || (action.strikes ?? 1) !== 1 || (action.targets ?? 1) !== 1 || action.targetIds !== undefined
        || (action.trigger === "heavy-hit") !== Number.isInteger(action.damageThreshold) || (action.damageThreshold !== undefined && action.damageThreshold < 1))) {
        throw new Error("Invalid hit-back reaction");
      }
      if (action.kind === "retort" && (!counter || !action.damage || !action.damageType)) throw new Error("Flat reaction damage needs its trigger and damage");
      if (action.targetIds !== undefined && (action.kind !== "save" || !Array.isArray(action.targetIds) || !action.targetIds.length
        || new Set(action.targetIds).size !== action.targetIds.length || action.targetIds.some(id => !actors.some(row => row.id === id)))) {
        throw new Error("Saving throws need known, unique target IDs");
      }
      if (action.targetIds && (action.targets ?? 1) !== action.targetIds.length) throw new Error("Saving throw target count differs from declared access");
      if (action.area !== undefined && (action.area !== true || actor.side !== "enemy" || action.kind !== "save" || !action.spell
        || (action.activation || "action") !== "action" || !!action.targetIds === !!action.targetGroups
        || action.condition || action.conditions || action.woundedDamage)) throw new Error("Area choices require an NPC damage spell with explicit recipients");
      if (action.targetGroups !== undefined) {
        if (!action.area || !Array.isArray(action.targetGroups) || !action.targetGroups.length || action.targetGroups.length > 32
          || action.targetGroups.some(ids => !Array.isArray(ids) || !ids.length || ids.length > 20 || new Set(ids).size !== ids.length
            || ids.some(id => !actors.some(row => row.id === id)))) throw new Error("Invalid area target choices");
        const keys = action.targetGroups.map(ids => JSON.stringify([...ids].sort()));
        if (new Set(keys).size !== keys.length || action.targets !== Math.max(...action.targetGroups.map(ids => ids.length))) {
          throw new Error("Area choices need distinct groups and their maximum target count");
        }
      }
      if (action.recharge !== undefined && (!Number.isInteger(action.recharge) || action.recharge < 2 || action.recharge > 6)) throw new Error("Unsupported recharge threshold");
      if (action.cost !== undefined && (!Number.isInteger(action.cost) || action.cost < 1 || action.cost > 3)) throw new Error("Invalid action cost");
      if (action.cost > 1 && action.activation !== "legendary") throw new Error("Unsupported action cost");
      if (action.uses !== undefined && (!Number.isInteger(action.uses) || action.uses < 0)) throw new Error("Invalid resource count");
      if (!Number.isInteger(action.targets ?? 1) || (action.targets ?? 1) < 1) throw new Error("Use concrete target counts in combat trials");
      if (action.kind === "attack" && action.bonusOutcomes === undefined && !Number.isFinite(action.bonus)) throw new Error("Attack bonus is required");
      if ((action.magical !== undefined && typeof action.magical !== "boolean") || (action.spell && action.magical === false)) {
        throw new Error("Invalid magic provenance");
      }
      if (action.kind === "attack" && !action.spell && action.magical === undefined
        && actors.some(target => target.side !== actor.side && target.nonmagicalAttackResistances?.includes(action.damageType))) {
        throw new Error("Conditional resistance needs attack magic provenance");
      }
      if (action.woundedDamage !== undefined) {
        if (action.kind !== "save" || (action.targets ?? 1) !== 1) throw new Error("Conditional damage requires one save target");
        parseDamage(action.woundedDamage);
      }
      if (action.onMiss !== undefined && (action.onMiss !== "half" || action.kind !== "attack"
        || actor.edition !== "2024" || action.spell?.level !== 0)) throw new Error("Half-miss damage requires a 2024 attack cantrip");
      if (action.strikes !== undefined && (action.kind !== "attack" || !Number.isInteger(action.strikes)
        || action.strikes < 1 || action.strikes > 20 || (action.targets ?? 1) !== 1)) throw new Error("Invalid sequential attack count");
      if (action.firstDamageBonus !== undefined && (!action.strikes || !action.spell || !Number.isFinite(action.firstDamageBonus)
        || action.firstDamageBonus < 0)) throw new Error("Invalid first damage-roll bonus");
      if (action.critical !== undefined && (!Number.isInteger(action.critical) || action.critical < 2 || action.critical > 20)) throw new Error("Invalid critical threshold");
      if (action.advantage !== undefined && ![-1, 0, 1].includes(action.advantage)) throw new Error("Unsupported advantage rule");
      if (action.kind === "save" && (!Number.isFinite(action.dc) || !abilities.has(action.save))) throw new Error("Save inputs are required");
      if (action.onSave && !["none", "half", "full"].includes(action.onSave)) throw new Error("Unsupported save result");
      if (action.duration !== undefined && (!Number.isInteger(action.duration) || action.duration < 1 || action.duration > 14400)) throw new Error("Invalid effect duration");
      if (action.concentration !== undefined && typeof action.concentration !== "boolean") throw new Error("Invalid concentration flag");
      if (action.concentration && !actor.edition) throw new Error("Concentration needs an explicit edition");
      if ((action.concentration || action.kind === "buff") && !action.duration) throw new Error("Persistent effects need a duration");
      if (action.duration && !action.concentration && action.kind !== "buff" && !applied.length) throw new Error("Duration needs a persistent effect");
      if ((action.repeatSave !== undefined || action.endsOnDamage !== undefined) && !applied.length) throw new Error("Condition timing needs a condition");
      if (applied.length > 1 && action.repeatSave) throw new Error("Combined repeat saves need a shared resolver");
      for (const flag of ["repeatSave", "endsOnDamage"]) if (action[flag] !== undefined && typeof action[flag] !== "boolean") throw new Error("Invalid condition timing");
      if (action.kind === "buff") {
        if (!action.effect || !Object.keys(action.effect).length || (action.damage && action.damage !== "0")) throw new Error("Invalid buff effect");
        for (const [key, value] of Object.entries(action.effect)) {
          if (["attackDie", "saveDie"].includes(key) && value === "1d4") continue;
          if (key === "acBonus" && Number.isFinite(value) && value >= 0) continue;
          throw new Error(`Unsupported buff field ${key}`);
        }
      } else if (action.effect) throw new Error("Buff fields require a buff action");
      if (damageReaction && (!Number.isInteger(action.damageThreshold) || action.damageThreshold < 1 || !action.targetIds)) throw new Error("Damage reactions need a threshold and declared target access");
      if (action.damageThreshold !== undefined && !damageReaction && !(counter && action.trigger === "heavy-hit")) throw new Error("Damage thresholds require an attack-damage reaction");
      if (action.activation === "reaction" && !damageReaction && !retaliation && !counter && action.kind !== "parry"
        && !(action.kind === "buff" && action.self && action.trigger === "hit" && action.effect?.acBonus > 0)) throw new Error("Unsupported activation reaction trigger");
      if (action.trigger !== undefined && action.activation !== "reaction") throw new Error("Triggers require a reaction");
      if (action.spell) {
        if (!actor.edition) throw new Error("Spell routines need an explicit edition");
        if (Object.keys(action.spell).some(key => !["level", "slot", "resource"].includes(key))
          || !Number.isInteger(action.spell.level) || action.spell.level < 0 || action.spell.level > 9
          || typeof action.spell.slot !== "boolean") throw new Error("Invalid spell declaration");
        if (action.spell.resource !== undefined && (typeof action.spell.resource !== "string" || !action.spell.resource || !action.spell.slot || !action.consumption || action.consumption[action.spell.resource] !== 1)) {
          throw new Error("Spell slot needs one declared shared cost");
        }
        if (action.spell.slot && (!(action.resource || action.spell.resource) || action.spell.level === 0)) throw new Error("Slot spells require a shared slot resource and level");
      }
    }
    for (const action of actions.values()) {
      if (action.transferMark !== undefined && (actions.get(action.transferMark)?.kind !== "mark"
        || !actions.get(action.transferMark)?.concentration)) throw new Error("Unknown transferable mark");
      for (const part of action.damageParts || []) if (part.requiresMark !== undefined
        && (typeof part.requiresMark !== "string" || actions.get(part.requiresMark)?.kind !== "mark"
          || !actions.get(part.requiresMark)?.concentration)) throw new Error("Unknown damage mark");
      if (action.requiresConcentration !== undefined && !actions.get(action.requiresConcentration)?.concentration) throw new Error("Unknown concentration prerequisite");
      if (action.requiresConcentration && action.concentration) throw new Error("A maintained action can't restart concentration");
    }
    for (const routine of actor.routines || []) {
      const entries = Array.isArray(routine) ? routine : routine.actions;
      if (!Array.isArray(routine)) {
        if (Object.keys(routine).some(key => !["actions", "resource", "when"].includes(key))) throw new Error("Unsupported routine field");
        if (!resourceKnown(routine.resource)) throw new Error("Unknown routine resource");
        validateWhen(routine.when);
      }
      if (!entries?.length || entries.some(id => !actions.has(id))) throw new Error(`Unknown routine action on ${actor.id}`);
      if (entries.some(id => (actions.get(id).activation || "action") !== "action")) throw new Error("Main routine contains another activation");
      if (new Set(entries).size !== entries.length) throw new Error("Represent repeated attacks as separate action IDs");
    }
  }
  if (new Set(actors.map(a => a.side)).size !== 2) throw new Error("Trials require two sides");
}

