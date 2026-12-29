import { parseDamage } from "./probability.mjs";
import { damageTypes } from "./damage-parts.mjs";

// dnd5e stores cantrips and 2014 pact spells unprepared
function spellReady(item, items) {
  if (item.level === 0) return true;
  const stored = item.preparation;
  if (!stored) return false;
  if (stored.prepared === true || stored.prepared > 0) return true;
  const how = stored.method ?? stored.mode;
  if (!how || ["spell", "prepared", "ritual"].includes(how)) return false;
  // a migrated 2014 warlock has no pact spell prepared
  if (stored.method === "pact") return !items.some(row => row.type === "spell" && row.level > 0 && row.preparation?.method === "pact" && row.preparation.prepared > 0);
  return true;
}

export function combatActivity(snapshot, itemId, activityId, { id = `${itemId}:${activityId}`, slot, targets = 1, variant } = {}) {
  const item = snapshot.items.find(row => row.id === itemId);
  const alternative = variant === undefined ? null : snapshot.variants?.[variant];
  if (variant !== undefined && (!Number.isInteger(variant) || variant < 0 || !alternative
    || alternative.activity?.itemId !== itemId || alternative.activity?.id !== activityId
    || (slot !== undefined && slot !== alternative.slot))) throw new Error("Invalid prepared activity variant");
  const activity = alternative?.activity ?? snapshot.activities.find(row => row.itemId === itemId && row.id === activityId);
  if (alternative?.slot) slot = alternative.slot;
  if (!item || !activity || activity.errors.length) throw new Error("Missing or invalid prepared activity");
  if (!["attack", "save", "heal"].includes(activity.type)) throw new Error("Activity needs a mechanic adapter");
  if (!id || typeof id !== "string" || !Number.isInteger(targets) || targets < 1 || targets > 10) throw new Error("Invalid activity selection");
  if (!["action", "bonus"].includes(activity.activation.type) || (activity.activation.value ?? 1) !== 1
    || activity.activation.condition) throw new Error("Activity needs activation timing");
  if (activity.concentration || activity.effects.length || !["", "inst"].includes(activity.duration.units ?? "")
    || activity.duration.special || item.flags?.cachedFor || Object.values(item.flags?.riders || {}).some(rows => rows.length)) {
    throw new Error("Activity needs effect or linked-activity handling");
  }
  if (item.type === "weapon" && !item.equipped) throw new Error("Weapon isn't equipped");
  if (item.type === "weapon") {
    const mode = activity.selection.attackMode;
    if (mode?.includes("offhand")) throw new Error("Offhand attacks need a turn adapter");
    const shield = snapshot.items.some(row => row.type === "equipment" && row.equipmentType === "shield" && row.equipped);
    if (shield && (mode === "twoHanded" || item.properties.includes("two") || item.properties.includes("amm"))) {
      throw new Error("Weapon use with a shield needs hand handling");
    }
  }
  if (item.attunement === "required" && !item.attuned) throw new Error("Item requires attunement");
  if (item.type === "spell" && !spellReady(item, snapshot.items)) throw new Error("Spell preparation needs review");
  const template = activity.target.template?.type, count = activity.target.affects?.count;
  if (activity.type === "attack" && (targets !== 1 || template || (count !== null && count !== undefined && count !== 1))) {
    throw new Error("Attack count needs a turn adapter");
  }
  if (!template && count != null && (!Number.isInteger(count) || targets > count)) throw new Error("Targets exceed the activity limit");
  if (!template && count == null && targets !== 1) throw new Error("Declare the activity's target limit");
  if (activity.target.affects?.special || activity.target.template?.count > 1) throw new Error("Targets need a mechanic adapter");
  if (!activity.damage.length) throw new Error("Activity has no prepared damage or healing");
  if (Object.keys(activity.critical).some(key => key !== "allow") || (activity.type === "attack" && activity.critical.allow === false)) {
    throw new Error("Activity needs critical damage handling");
  }
  const action = { id, kind: activity.type, activation: activity.activation.type, targets }, resources = {}, consumption = {};
  const addCost = (key, amount) => {
    const pool = snapshot.resources[key];
    if (!key || !pool || !Number.isSafeInteger(pool.value) || pool.value < 0 || !Number.isSafeInteger(amount) || amount < 0) {
      throw new Error("Invalid activity resource cost");
    }
    resources[key] = pool.value;
    if (amount) consumption[key] = (consumption[key] || 0) + amount;
  };
  for (const target of activity.consumption.targets) {
    if (!target.resource || target.outcomes.length !== 1 || target.outcomes[0].chance !== 1) throw new Error("Activity needs variable cost handling");
    if (target.type === "attribute" && !/^(spells\.(spell[1-9]|pact)|resources\.[\w-]+)\.value$/.test(target.target)) {
      throw new Error("Attribute cost needs a mechanic adapter");
    }
    addCost(target.resource, target.outcomes[0].value);
  }
  if (item.type === "spell") {
    if (!Number.isInteger(item.level) || item.level < 0 || item.level > 9) throw new Error("Invalid spell level");
    action.spell = { level: item.level, slot: activity.consumption.spellSlot };
    if (action.spell.slot) {
      const key = slot ?? `slot:spell${item.level}`, pool = snapshot.resources[key];
      if (!/^slot:(spell[1-9]|pact)$/.test(key) || !Number.isInteger(pool?.level) || pool.level < item.level || pool.level > 9 || item.level === 0
        || (activity.selection.scaling ?? 0) !== pool.level - item.level) throw new Error("Spell damage must be prepared for the selected slot");
      addCost(key, 1); action.spell.level = pool.level; action.spell.resource = key;
      if (consumption[key] !== 1) throw new Error("Spell slot cost is ambiguous");
    } else if (slot !== undefined) throw new Error("Activity doesn't spend a spell slot");
  } else if (slot !== undefined || activity.consumption.spellSlot) throw new Error("Slot use needs a spell adapter");
  if (activity.type === "attack") {
    const attack = activity.attack;
    if (!attack || !["mwak", "rwak", "msak", "rsak"].includes(attack.type)
      || !["str", "dex", "con", "int", "wis", "cha"].includes(attack.ability)
      || !Number.isInteger(attack.critical) || attack.critical < 2 || attack.critical > 20) throw new Error("Invalid prepared attack");
    if (item.type !== "weapon" && item.type !== "spell") throw new Error("Attack provenance needs a mechanic adapter");
    action.bonusOutcomes = structuredClone(attack.outcomes); action.critical = attack.critical;
    action.attackProfile = { ability: attack.ability, type: attack.type.startsWith("m") ? "melee" : "ranged", source: item.type };
    const base = activity.damage.findIndex(row => row.base);
    if (item.type === "weapon" && base >= 0) action.attackProfile.damagePart = base;
    const ammoId = activity.selection.ammunition;
    const ammunition = ammoId ? snapshot.items.find(row => row.id === ammoId) : null;
    if (ammoId && !ammunition) throw new Error("Missing selected ammunition");
    if (item.properties.includes("amm") && !ammunition) throw new Error("Ammunition weapon has no selected ammunition");
    if (ammunition && !ammunition.properties.includes("ret")) addCost(`quantity:${ammunition.id}`, 1);
    else if (!ammunition && activity.selection.attackMode?.startsWith("thrown") && !item.properties.includes("ret")) addCost(`quantity:${item.id}`, 1);
  }
  if (activity.type === "save") {
    if (!activity.save || activity.save.abilities.length !== 1 || !["str", "dex", "con", "int", "wis", "cha"].includes(activity.save.abilities[0])
      || !Number.isFinite(activity.save.dc) || !["none", "half", "full"].includes(activity.save.onSave)) throw new Error("Saving throw needs a mechanic adapter");
    action.save = activity.save.abilities[0]; action.dc = activity.save.dc; action.onSave = activity.save.onSave;
  }
  const parts = activity.damage.map(part => {
    parseDamage(part.formula);
    if (part.options.critical && Object.keys(part.options.critical).length) throw new Error("Damage part needs critical handling");
    const type = part.options.type;
    if (part.options.types?.length > 1 || (activity.type === "heal" ? type !== "healing" : !damageTypes.has(type))) {
      throw new Error("Damage type needs an explicit supported choice");
    }
    return { damage: part.formula, damageType: type, magical: item.type === "spell" || !!part.options.properties?.includes("mgc") };
  });
  if (activity.type === "heal") {
    if (parts.length !== 1 || targets !== 1 || template) throw new Error("Healing allocation needs a mechanic adapter");
    action.damage = parts[0].damage;
    if (activity.range.units === "self") action.self = true;
  } else action.damageParts = parts;
  if (Object.keys(consumption).length) action.consumption = consumption;
  return { action, resources, source: { itemId, activityId, ...(variant === undefined ? {} : { variant }) }, requirements: [
    "Review complete spell and feature semantics before choosing a routine",
    "Declare attack count, target access and casting choices for each turn",
    "Preserve prepared bonus provenance, d20 options and effect expiry"
  ] };
}
