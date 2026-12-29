import { crToNumber } from "./cr-engine.js";
import { VALID_DAMAGE_TYPES } from "./utils.js";

export function spellDamageParts(spell, { base = false, wounded = false } = {}) {
  const fb = spell.fallback || {};
  if (fb.damage_parts === undefined) {
    if (spell._resolvedDamageParts !== undefined) throw new Error("Mixed spell damage needs base components");
    const damage = wounded && fb.wounded_damage
      ? (!base && spell._resolvedWoundedDamage) || fb.wounded_damage : (!base && spell._resolvedDamage) || fb.damage;
    return damage ? [[...damage]] : [];
  }
  if (fb.type !== "save" || fb.damage !== undefined || fb.wounded_damage !== undefined || spell._resolvedDamage !== undefined
    || fb.add_modifier || !["action", "bonus"].includes(fb.activation_type || "action")) {
    throw new Error("Mixed spell damage requires one saving-throw component list");
  }
  const parts = !base && spell._resolvedDamageParts !== undefined ? spell._resolvedDamageParts : fb.damage_parts;
  for (const list of [fb.damage_parts, parts]) {
    if (!Array.isArray(list) || !list.length || list.length > 20 || new Set(list.map(part => part?.[1])).size !== list.length) {
      throw new Error("Mixed spell damage needs distinct types");
    }
    for (const part of list) {
      if (!Array.isArray(part) || part.length !== 2 || typeof part[0] !== "string" || !VALID_DAMAGE_TYPES.has(part[1])) {
        throw new Error("Invalid spell damage component");
      }
      const match = part[0].replace(/\s+/g, "").match(/^(?:(\d+)d(\d+)|(\d+))([+-]\d+)?$/i);
      if (!match || !Number.isSafeInteger(Number(match[1] || match[3]) + Number(match[4] || 0)) || (match[1] && (+match[1] < 1 || +match[1] > 100 || +match[2] < 1 || +match[2] > 100))
        || Number(match[1] || match[3]) + Number(match[4] || 0) < 0) throw new Error("Unsupported mixed spell formula");
    }
  }
  if (parts.length !== fb.damage_parts.length || parts.some((part, index) => part[1] !== fb.damage_parts[index][1])) {
    throw new Error("Fitted spell components changed damage types");
  }
  return parts.map(part => [...part]);
}

export function spellAttackCount(spell, creature) {
  const fb = spell.fallback || {};
  if (fb.attacks === undefined && fb.attack_scaling === undefined) return 1;
  if (fb.type !== "attack" || fb.damage_parts || fb.wounded_damage || !fb.damage
    || !Number.isInteger(fb.attacks) || fb.attacks < 1 || fb.attacks > 20
    || (fb.attack_scaling !== undefined && fb.attack_scaling !== "cantrip")) throw new Error("Invalid spell attack count");
  if (!["creature", "creatureOrObject"].includes(fb.target_type)) throw new Error("Counted spells require a target type");
  if (fb.attack_scaling === undefined) return fb.attacks;
  if (!spell.cantrip || fb.attacks !== 1) throw new Error("Cantrip attacks require one base attack");
  const cr = creature?.builtCR ?? creature?.cr;
  if (cr === null || cr === "") throw new Error("Missing NPC CR for cantrip attacks");
  const level = crToNumber(cr);
  if (!Number.isFinite(level) || level < 0 || level > 30) throw new Error("Cantrip attacks require the generated NPC's CR");
  return 1 + Number(level >= 5) + Number(level >= 11) + Number(level >= 17);
}
