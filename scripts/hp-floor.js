import { damageTotal, queueFloorConcentration } from "./compat.js";

const damageContexts = new WeakMap();
const sentDamage = new WeakMap();
const HEALING_TYPES = new Set(["healing", "temphp", "maximum"]);

function zeroHPProtection(effect = {}) {
  const types = effect?.prevent_zero_hp;
  if (!Array.isArray(types)) return [];
  return [...new Set(types.filter(type => typeof type === "string" && type && !HEALING_TYPES.has(type)))];
}

function protectedTypes(actor) {
  const types = new Set();
  for (const effect of actor.appliedEffects ?? []) {
    if (effect.disabled || effect.isSuppressed) continue;
    const values = effect.flags?.["encounter-forge"]?.preventZeroHP;
    if (!Array.isArray(values)) continue;
    for (const type of values) if (typeof type === "string" && type && !HEALING_TYPES.has(type)) types.add(type);
  }
  return types;
}

function captureDamageFloor(actor, damages, options = {}) {
  if (!protectedTypes(actor).size) return;
  const stack = damageContexts.get(options) ?? [];
  const context = { actor, damages };
  stack.push(context);
  damageContexts.set(options, stack);
  // native preApplyDamage runs before the first await
  queueMicrotask(() => {
    const index = stack.indexOf(context);
    if (index !== -1) stack.splice(index, 1);
    if (!stack.length && damageContexts.get(options) === stack) damageContexts.delete(options);
  });
  if (options.midi) sendDamage(actor, damages, options);
}

function applyDamageFloor(actor, amount, updates, options = {}) {
  const stack = damageContexts.get(options);
  const index = stack?.findLastIndex(context => context.actor === actor) ?? -1;
  if (index === -1) return applySentFloor(actor, updates, options);
  const { damages } = stack.splice(index, 1)[0];
  if (!stack.length) damageContexts.delete(options);
  if (options.ignore === true || options.encounterForge?.ignoreHPFloor === true) return;
  const hp = actor.system?.attributes?.hp;
  const value = updates["system.attributes.hp.value"];
  if (!(hp?.value > 0) || !Number.isFinite(value) || value > 0 || !(amount > 0)) return;
  if (damageTotal(damages) !== amount) return;
  const types = protectedTypes(actor);
  if (!types.size || !damages.some(part => types.has(part.type) && part.value > 0)) return;
  const maximum = hp.max + (updates["system.attributes.hp.tempmax"] ?? hp.tempmax ?? 0);
  if (maximum < 1 || damageTotal(damages, types) >= hp.value + (hp.temp ?? 0)) return;
  updates["system.attributes.hp.value"] = 1;
  queueFloorConcentration(actor, updates, damages, options);
}

// MidiQOL applies later from a socket copy of its options
function sendDamage(actor, damages, options) {
  let parts = sentDamage.get(actor);
  if (!parts) {
    parts = [];
    sentDamage.set(actor, parts);
    // MidiQoL applies weapon and bonus damage in separate calls
    queueMicrotask(() => sentDamage.delete(actor));
  }
  for (const part of damages) if (Number.isFinite(part.value)) parts.push({ type: part.type, value: part.value });
  options.encounterForge = { ...options.encounterForge, floorParts: parts };
  // MidiQOL 14.7's damage card keeps only its own block
  if (typeof options.midi === "object") options.midi.encounterForge = { floorParts: parts };
}

function applySentFloor(actor, updates, options) {
  const sent = options.encounterForge?.floorParts ?? options.midi?.encounterForge?.floorParts;
  if (!Array.isArray(sent) || options.ignore === true || options.encounterForge?.ignoreHPFloor === true) return;
  const hp = actor.system?.attributes?.hp;
  const value = updates["system.attributes.hp.value"];
  if (!(hp?.value > 0) || !Number.isFinite(value) || value > 0) return;
  const types = protectedTypes(actor);
  const parts = sent.filter(part => typeof part?.type === "string" && part.value > 0 && !HEALING_TYPES.has(part.type));
  if (!parts.some(part => types.has(part.type))) return;
  const maximum = hp.max + (updates["system.attributes.hp.tempmax"] ?? hp.tempmax ?? 0);
  const other = Math.trunc(parts.reduce((sum, part) => sum + (types.has(part.type) ? 0 : part.value), 0));
  if (maximum < 1 || other >= hp.value + (hp.temp ?? 0)) return;
  updates["system.attributes.hp.value"] = 1;
}

export { zeroHPProtection, captureDamageFloor, applyDamageFloor };
