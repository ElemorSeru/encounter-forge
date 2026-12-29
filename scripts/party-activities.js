import { readActorDefenses } from "./party-defenses.js";
import { saveBonusDistribution } from "./save-distribution.js";

function copy(value) {
  if (value?.toObject) value = value.toObject(false);
  if (value instanceof Set || Array.isArray(value)) return [...value].map(copy);
  if (value instanceof Map) return Object.fromEntries([...value].map(([key, entry]) => [key, copy(entry)]));
  if (value instanceof Date) return value.toISOString();
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, copy(entry)]));
  return value;
}
const formula = (parts, data) => Roll.replaceFormulaData(parts.map(String).join(" + ") || "0", data, { missing: "UNRESOLVED", warn: false });

function initiativeConfig(actor) {
  if (actor.getInitiativeRollConfig) return actor.getInitiativeRollConfig();
  const roll = actor.getInitiativeRoll(), die = roll.terms[0], options = roll.options;
  const advantage = options.advantageMode ?? 0;
  if (die?.faces !== 20 || ![-1, 0, 1].includes(advantage) || die.number !== (advantage ? 2 : 1)
    || die.modifiers.some(modifier => !["r1=1", "min10", "kh", "kl"].includes(modifier))
    || (roll.terms.length > 1 && roll.terms[1].operator !== "+")) throw new Error("Unsupported native initiative roll");
  return { parts: [Roll.getFormula(roll.terms.slice(2)) || "0"], data: roll.data,
    options: { advantage: advantage === 1, disadvantage: advantage === -1, halflingLucky: options.halflingLucky,
      minimum: options.reliableTalent ? 10 : 1 } };
}

export function readPreparedActivity(activity, choices) {
  const item = activity.item, selected = choices[activity.id] || {}, errors = [];
  if (Object.getPrototypeOf(selected) !== Object.prototype
    || Object.keys(selected).some(key => !["attackMode", "ammunition", "scaling"].includes(key))) throw new Error("Unknown activity choice");
  const modes = item.system.attackModes || [];
  const ammunition = item.system.ammunitionOptions ?? (item.system.properties?.has?.("amm") && activity.actor
    ? activity.actor.items.filter(row => row.type === "consumable" && row.system.type?.value === "ammo"
      && (!item.system.ammunition?.type || row.system.type.subtype === item.system.ammunition.type))
      .map(row => ({ value: row.id, label: `${row.name} (${row.system.quantity})`, disabled: !row.system.quantity }))
      .sort((a, b) => a.label.localeCompare(b.label, game.i18n.lang)) : []);
  let attackMode = selected.attackMode ?? item.getFlag("dnd5e", `last.${activity.id}.attackMode`);
  if (selected.attackMode !== undefined && !modes.some(row => row.value === attackMode)) throw new Error("Unknown attack mode");
  if (!modes.some(row => row.value === attackMode)) attackMode = modes[0]?.value;
  let ammoId = selected.ammunition ?? item.getFlag("dnd5e", `last.${activity.id}.ammunition`);
  if (selected.ammunition !== undefined && selected.ammunition !== "" && !ammunition.some(row => row.value === ammoId)) throw new Error("Unknown ammunition");
  if (!ammunition.some(row => row.value === ammoId)) ammoId = selected.ammunition === "" ? "" : ammunition[0]?.value;
  const ammo = ammoId ? activity.actor.items.get(ammoId) : null;
  const scaling = selected.scaling;
  if (scaling !== undefined && (!Number.isInteger(scaling) || scaling < 0 || scaling > 20)) throw new Error("Invalid activity scaling");
  const result = { id: activity.id, itemId: item.id, type: activity.type, name: activity.name,
    activation: copy(activity.activation), target: copy(activity.target), range: copy(activity.range), duration: copy(activity.duration),
    effects: copy(activity.effects), concentration: activity.requiresConcentration === true,
    selection: { attackMode: attackMode ?? null, ammunition: ammoId ?? null, scaling: scaling ?? null },
    choices: { attackModes: copy(modes), ammunition: copy(ammunition) },
    consumption: { spellSlot: !!(activity.requiresSpellSlot && activity.consumption?.spellSlot), targets: [] }, errors };
  if (activity.type === "attack") {
    const attack = activity.getAttackData({ attackMode, ammunition: ammoId });
    if (!activity.getActionType && ammo?.system.magicAvailable && ammo.system.magicalBonus) attack.parts.push(ammo.system.magicalBonus);
    const text = formula(attack.parts, attack.data);
    result.attack = { formula: text, outcomes: saveBonusDistribution(text), ability: activity.ability,
      critical: activity.criticalThreshold, type: activity.getActionType?.(attackMode) ?? activity.actionType };
  }
  if (activity.type === "save") result.save = { abilities: typeof activity.save.ability === "string" ? [activity.save.ability] : [...activity.save.ability],
    dc: activity.save.dc.value, onSave: activity.damage.onSave };
  const config = activity.getDamageConfig({ attackMode, ammunition: ammo, scaling, isCritical: false });
  result.critical = copy(config.critical || {});
  result.damage = (config.rolls || []).map(roll => ({ formula: formula(roll.parts, roll.data), options: copy(roll.options || {}), base: roll.base === true }));
  for (const target of activity.consumption?.targets || []) {
    const row = { type: target.type, target: target.target, scaling: copy(target.scaling), combatOnly: target.combatOnly === true };
    const roll = target.resolveCost({ evaluate: false, config: { scaling } });
    row.formula = formula([roll.formula], roll.data);
    row.outcomes = saveBonusDistribution(row.formula);
    if (target.type === "activityUses") row.resource = `activity:${item.id}:${activity.id}`;
    else if (target.type === "itemUses") row.resource = `item:${target.target || item.id}`;
    else if (target.type === "material") row.resource = `quantity:${target.target || item.id}`;
    else if (target.type === "attribute") row.resource = /^spells\.(spell[1-9]|pact)\.value$/.test(target.target)
      ? `slot:${target.target.split(".")[1]}` : `attribute:${target.target}`;
    else errors.push(`Consumption ${target.type} needs a resource adapter`);
    result.consumption.targets.push(row);
  }
  return result;
}

export function readActorCombatInput(actor, choices = {}) {
  if (!actor || !actor.id || !actor.system || !actor.items) throw new Error("Missing prepared actor");
  if (!choices || Object.getPrototypeOf(choices) !== Object.prototype) throw new Error("Invalid activity choices");
  const errors = [], unread = [], resources = {}, activities = [], items = [];
  let preparedInitiative = null;
  try {
    const config = initiativeConfig(actor), options = config.options;
    if (options.fixed !== undefined) {
      if (!Number.isFinite(options.fixed)) throw new Error("Invalid fixed initiative");
      preparedInitiative = { fixed: options.fixed };
    } else {
      const advantage = Number(!!options.advantage) - Number(!!options.disadvantage);
      if (options.halflingLucky && advantage && game.system.version !== "5.1.10") throw new Error("Lucky initiative needs a reviewed native reroll policy");
      preparedInitiative = { bonus: saveBonusDistribution(formula(config.parts, config.data)), advantage,
        rerollOne: options.halflingLucky === true, minimum: Math.max(1, options.minimum ?? 1), maximum: Math.min(20, options.maximum ?? 20) };
    }
  } catch (error) { errors.push(`Initiative: ${error.message}`); }
  const resource = (key, value, maximum, extra = {}) => {
    if (!Number.isFinite(value) || value < 0 || (maximum !== null && (!Number.isFinite(maximum) || maximum < 0))) {
      errors.push(`${key}: invalid prepared resource`); return;
    }
    resources[key] = { value, maximum, ...extra };
  };
  const uses = (key, data) => {
    if (!data?.max && !data?.spent) return;
    resource(key, data.value, data.max, { spent: data.spent, recovery: copy(data.recovery || []) });
  };
  for (const [key, slot] of Object.entries(actor.system.spells || {})) {
    if (key === "pact" && slot.value === 0 && slot.max === undefined && slot.level === undefined) continue;
    if (/^spell[1-9]$/.test(key) || key === "pact") resource(`slot:${key}`, slot.value, slot.max, { level: slot.level ?? Number(key.slice(5)) });
  }
  for (const item of actor.items) {
    const system = item.system;
    items.push({ id: item.id, name: item.name, type: item.type, identifier: system.identifier ?? null,
      source: item._stats?.compendiumSource ?? null, rules: system.source?.rules ?? null,
      levels: system.levels ?? null, level: system.level ?? null, equipped: system.equipped ?? null,
      equipmentType: item.type === "equipment" ? system.type?.value ?? null : null,
      flags: copy(item.flags?.dnd5e || {}),
      attuned: system.attuned ?? null, attunement: system.attunement ?? null,
      preparation: "prepared" in system ? { method: system.method, prepared: system.prepared } : copy(system.preparation ?? null),
      properties: [...(system.properties || [])] });
    uses(`item:${item.id}`, system.uses);
    if (Number.isFinite(system.quantity)) resource(`quantity:${item.id}`, system.quantity, null);
    for (const activity of system.activities || []) {
      uses(`activity:${item.id}:${activity.id}`, activity.uses);
      try { activities.push(readPreparedActivity(activity, choices[item.id] || {})); }
      catch (error) {
        // dnd5e's duration getter throws on Cast activities
        if (choices[item.id]) errors.push(`${item.id}/${activity.id}: ${error.message}`);
        else unread.push({ itemId: item.id, activityId: activity.id, reason: "Activity couldn't be read", detail: error.message });
      }
    }
  }
  for (const activity of activities) for (const target of activity.consumption.targets) {
    if (target.type === "attribute" && !Object.hasOwn(resources, target.resource)) {
      const value = foundry.utils.getProperty(actor.system, target.target);
      const maximum = target.target.endsWith(".value") ? foundry.utils.getProperty(actor.system, target.target.slice(0, -5) + "max") : null;
      resource(target.resource, value, Number.isFinite(maximum) ? maximum : null);
    }
    if (target.resource && !Object.hasOwn(resources, target.resource)) activity.errors.push(`Missing resource ${target.resource}`);
  }
  const defenses = readActorDefenses(actor);
  for (const [itemId, values] of Object.entries(choices)) {
    const item = actor.items.get(itemId);
    if (!item || !values || Object.getPrototypeOf(values) !== Object.prototype) { errors.push(`${itemId}: invalid activity choices`); continue; }
    for (const id of Object.keys(values)) if (!item.system.activities?.get(id)) errors.push(`${itemId}/${id}: unknown activity`);
  }
  const effects = [...(actor.appliedEffects || [])].map(effect => ({ id: effect.id, uuid: effect.uuid, origin: effect.origin,
    changes: copy(effect.changes), statuses: [...(effect.statuses || [])], duration: copy(effect.duration), disabled: effect.disabled,
    suppressed: effect.isSuppressed === true }));
  return { version: 1, id: actor.id, uuid: actor.uuid, name: actor.name, type: actor.type,
    hp: copy(actor.system.attributes?.hp), initiative: copy(actor.system.attributes?.init), preparedInitiative,
    traits: copy(actor.system.traits), flags: copy(actor.flags?.dnd5e || {}), defenses, effects, items, activities, unread, resources, errors,
    limitations: ["Prepared activity inputs, not a complete combat policy", "Roll dialogs and evaluation hooks aren't executed",
      "Extra attacks, riders, mastery, reactions and conditional features require turn adapters",
      "Active bonuses require effect provenance and expiry before combat use", "Slot selection and scaling need explicit casting choices"] };
}

export function readActorCombatOptions(actor) {
  const snapshot = readActorCombatInput(actor);
  snapshot.variants = []; snapshot.variantErrors = [];
  for (const base of snapshot.activities) {
    if (!["attack", "save", "heal"].includes(base.type)) continue;
    const item = actor.items.get(base.itemId), activity = item.system.activities.get(base.id);
    const slots = base.consumption.spellSlot ? Object.entries(snapshot.resources)
      .filter(([key, pool]) => key.startsWith("slot:") && pool.value > 0 && pool.level >= item.system.level).map(([key]) => key) : [null];
    const nativeModes = base.choices.attackModes.filter(row => typeof row.value === "string");
    const modes = base.type === "attack" && nativeModes.length ? nativeModes.map(row => row.value) : [null];
    const ammunition = base.type === "attack" && base.choices.ammunition.length ? base.choices.ammunition.map(row => row.value) : [null];
    let capped = false;
    options: for (const slot of slots) for (const attackMode of modes) for (const ammo of ammunition) {
      if (snapshot.variants.length >= 256) { capped = true; break options; }
      const selected = {};
      if (slot) selected.scaling = snapshot.resources[slot].level - item.system.level;
      if (attackMode != null) selected.attackMode = attackMode;
      if (ammo != null) selected.ammunition = ammo;
      try {
        const prepared = readPreparedActivity(activity, { [activity.id]: selected });
        for (const target of prepared.consumption.targets) if (target.resource && !Object.hasOwn(snapshot.resources, target.resource)) {
          prepared.errors.push(`Missing resource ${target.resource}`);
        }
        snapshot.variants.push({ activity: prepared, slot });
      } catch (error) { snapshot.variantErrors.push({ itemId: item.id, activityId: activity.id, slot, selected, error: error.message }); }
    }
    if (capped) snapshot.variantErrors.push({ itemId: item.id, activityId: activity.id, slot: null, selected: {}, error: "Too many prepared options to model" });
  }
  return snapshot;
}
