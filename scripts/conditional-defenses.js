import { applyDamageResistance, associatedActivity } from "./compat.js";

const MODULE_ID = "encounter-forge";
const HEALING_TYPES = new Set(["healing", "temphp", "maximum"]);

function nonmagicalAttackResistance(effect = {}) {
  const types = effect?.nonmagical_attack_resistance;
  if (!Array.isArray(types)) return [];
  return [...new Set(types.filter(type => typeof type === "string" && type && !HEALING_TYPES.has(type)))];
}

function applyConditionalDefenses(actor, damages, options = {}) {
  if (options.ignore === true || options.ignore?.resistance === true) return;
  const types = new Set();
  for (const effect of actor.appliedEffects ?? []) {
    if (effect.disabled || effect.isSuppressed) continue;
    const values = effect.flags?.[MODULE_ID]?.nonmagicalAttackResistance;
    if (!Array.isArray(values)) continue;
    for (const type of values) if (typeof type === "string" && type && !HEALING_TYPES.has(type)) types.add(type);
  }
  if (!types.size) return;
  const activity = associatedActivity(options.originatingMessage);
  const attack = options.encounterForge?.attack ?? (activity ? activity.type === "attack" : null);
  if (attack === false || options.encounterForge?.magical === true || activity?.item?.type === "spell"
    || activity?.attack?.type?.classification === "spell" || activity?.item?.system?.properties?.has?.("mgc")) return;
  const weaponAttack = damage => attack === true
    || ((damage.properties?.has?.("mwak") || damage.properties?.has?.("rwak")) && !damage.properties.has("spell"));
  applyDamageResistance(damages, damage => types.has(damage.type) && weaponAttack(damage) && !damage.properties?.has?.("mgc")
    && !options.ignore?.resistance?.has?.(damage.type)
    && options.downgrade !== true && !options.downgrade?.has?.(damage.type), {
    threshold: actor.system?.attributes?.hp?.dt ?? 0,
    ignoreThreshold: options.ignore?.threshold === true
  });
}

export { nonmagicalAttackResistance, applyConditionalDefenses };
