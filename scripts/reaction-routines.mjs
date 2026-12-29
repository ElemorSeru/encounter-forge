import { parseDamage } from "./probability.mjs";
import { resolveFeatureDamage, VALID_DAMAGE_TYPES } from "./utils.js";
import { dcStatOf, saveDC } from "./cr-engine.js";

const reviewedDescription = "When this creature takes 10 or more damage from a single attack, it can use its reaction to release a burst of its elemental energy. Each creature within 10 feet must succeed on a DC {dc} Dexterity saving throw or take {damage} {damageType} damage.";

const PARRY_RULE_IDS = ["parry", "turn_aside", "bracing_guard", "unfeeling_guard"];
export const HIT_BACK = { riposte: "melee-miss", snap_back: "melee-miss", savage_retaliate: "melee-hit", dragon_retaliation: "heavy-hit" };
export const HIT_BACK_CHANCE = { "melee-miss": 0.6, "melee-hit": 0.8, "heavy-hit": 0.5 };
export const SPITE_REBOUND = { damage: "1d6", type: "force", trigger: "melee-hit" };

export function reactionRoutines(creature, actorId, access) {
  if (typeof actorId !== "string" || !actorId || !access || ![Object.prototype, null].includes(Object.getPrototypeOf(access))) {
    throw new Error("Declare a reaction source and area access");
  }
  const traits = creature.traits || [], actions = [], unmodeled = [];
  for (const [id, targets] of Object.entries(access)) {
    if (id !== "elemental_discharge" || traits.filter(trait => trait.id === id).length !== 1
      || !Array.isArray(targets) || !targets.length || !targets.includes(actorId)
      || targets.some(target => typeof target !== "string" || !target) || new Set(targets).size !== targets.length) {
      throw new Error("Reaction access must name the source and every affected creature without duplicates");
    }
  }
  for (const [index, trait] of traits.entries()) {
    if (PARRY_RULE_IDS.includes(trait.id)) {
      const bonus = creature.profBonus ?? creature.stats?.prof;
      if (trait._fullClone || !trait.description?.endsWith("When an attacker the creature can see hits it with a melee attack, the creature can use its reaction to add its proficiency bonus to its AC against that attack, potentially causing it to miss.")
        || trait.activation_type !== "reaction" || trait.activation_cost !== 1 || !Number.isSafeInteger(bonus) || bonus < 1
        || ["effect", "control", "uses", "recharge", "legendary_type", "action_type", "damage_fallback", "_resolvedDamage"].some(key => trait[key] !== undefined)) {
        throw new Error("Parry differs from the reviewed reaction definition");
      }
      actions.push({ id: `reaction-${index}`, kind: "parry", activation: "reaction", trigger: "hit", bonus, requiresSight: true });
      unmodeled.push(`reaction-${index}: Parry assumes visible attackers. Geometry, invisibility and native reaction tracking remain manual`);
      continue;
    }
    if (HIT_BACK[trait.id]) {
      const formula = trait._resolvedDamage ?? trait.damage_fallback, stats = creature.stats || {};
      if (trait._fullClone || trait.activation_type !== "reaction" || !["mwak", "rwak", "msak", "rsak"].includes(trait.action_type) || !formula) {
        unmodeled.push(`reaction-${index}: ${trait.name} has no reviewed attack`);
        continue;
      }
      const ability = trait.attack_ability === "spellcasting" ? stats.spellcasting : trait.attack_ability || (trait.uses_dex || ["rwak", "rsak"].includes(trait.action_type) ? "dex" : "str");
      const mod = Math.floor(((stats[ability] ?? 10) - 10) / 2), bonus = trait.add_modifier === false ? 0 : mod;
      parseDamage(formula[0]);
      if (!VALID_DAMAGE_TYPES.has(formula[1])) throw new Error("Unsupported reaction damage type");
      actions.push({ id: `reaction-${index}`, kind: "attack", activation: "reaction", trigger: HIT_BACK[trait.id],
        damage: `${formula[0]}${bonus ? `${bonus > 0 ? "+" : ""}${bonus}` : ""}`, damageType: formula[1],
        attackType: trait.action_type.startsWith("m") ? "melee" : "ranged", bonus: (creature.profBonus ?? stats.prof ?? 0) + mod - (trait.hit_penalty ?? 0),
        magical: ["msak", "rsak"].includes(trait.action_type), ...(trait.id === "riposte" ? { advantage: 1 } : {}),
        ...(trait.id === "dragon_retaliation" ? { damageThreshold: 15 } : {}) });
      unmodeled.push(`reaction-${index}: ${trait.name} assumes the attacker is in reach`);
      continue;
    }
    if (trait.id === "spite_rebound") {
      if (trait._fullClone || trait.activation_type !== "reaction" || !/The attacker takes 1d6 force damage\.$/.test(trait.description ?? "")) {
        unmodeled.push(`reaction-${index}: ${trait.name} differs from the reviewed text`);
        continue;
      }
      actions.push({ id: `reaction-${index}`, kind: "retort", activation: "reaction", trigger: SPITE_REBOUND.trigger, damage: SPITE_REBOUND.damage, damageType: SPITE_REBOUND.type });
      continue;
    }
    if (trait.id !== "elemental_discharge") continue;
    if (!Object.hasOwn(access, trait.id)) { unmodeled.push(`reaction-${index}: missing explicit area access`); continue; }
    if (trait._fullClone || trait.description !== reviewedDescription || trait.activation_type !== "reaction" || trait.activation_cost !== 1
      || trait.action_type !== "save" || trait.save_stat !== "dex" || trait.on_save !== "none"
      || trait.damage_type_source !== "primary-attack" || trait.range_units !== "self"
      || trait.area?.type !== "radius" || trait.area.size !== 10 || Object.keys(trait.area).length !== 2
      || trait.effect || trait.control || trait.recharge || trait.uses || trait.legendary_type || trait.range || trait.aoe_targets
      || JSON.stringify(trait.damage_fallback) !== JSON.stringify(["2d6", "fire"])) {
      throw new Error("Elemental Discharge differs from the reviewed reaction definition");
    }
    const damage = resolveFeatureDamage(trait, creature), stats = creature.stats || {};
    parseDamage(damage[0]);
    if (!VALID_DAMAGE_TYPES.has(damage[1])) throw new Error("Unsupported reaction damage type");
    const targets = access[trait.id];
    actions.push({ id: `reaction-${index}`, kind: "save", activation: "reaction", trigger: "attack-damage", damageThreshold: 10,
      damage: damage[0], damageType: damage[1], save: "dex", onSave: "none",
      dc: saveDC(creature.profBonus ?? stats.prof, stats, dcStatOf(trait)),
      targetIds: [...targets], targets: targets.length });
    unmodeled.push(`reaction-${index}: declared area access assumes unchanged geometry; mixed damage packets and automatic native reaction tracking remain outside this adapter`);
  }
  return { actions, unmodeled };
}
