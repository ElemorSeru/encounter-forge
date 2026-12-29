function hasDamageAdjustment(damage, kind) {
  return damage.active?.[kind] || damage.active?.type?.[kind] || damage.active?.all?.[kind];
}

function applyDamageResistance(damages, qualifies, { threshold = 0, ignoreThreshold = false } = {}) {
  if (!Array.isArray(damages) || damages.some(damage => !Number.isFinite(damage.value))) return;
  const aggregate = Number.isFinite(damages.amount);
  const total = () => damages.reduce((sum, damage) => sum + (["temphp", "maximum"].includes(damage.type) ? 0 : damage.value), 0)
    + Math.min(0, damages.tempMax ?? 0);
  const offset = aggregate ? damages.amount - Math.trunc(total()) : 0;
  let changed = false;
  for (const damage of damages) {
    if (damage.value <= 0 || hasDamageAdjustment(damage, "resistance") || !qualifies(damage)) continue;
    const vulnerability = hasDamageAdjustment(damage, "vulnerability") ? 2 : 1;
    damage.value = Math.trunc(damage.value / vulnerability / 2) * vulnerability;
    damage.active ??= {};
    if (aggregate) (damage.active.type ??= {}).resistance = true;
    else damage.active.resistance = true;
    damage.active.multiplier = (damage.active.multiplier ?? 1) / 2;
    changed = true;
  }
  if (!changed || !aggregate) return;
  damages.amount = Math.trunc(total()) + offset;
  if (!ignoreThreshold && damages.amount > 0 && damages.amount < threshold) {
    damages.amount = 0;
    for (const damage of damages) {
      damage.value = 0;
      damage.active ??= {};
      damage.active.multiplier = 0;
      damage.active.threshold = true;
    }
  }
}

const damageApplications = new WeakSet();

// dnd5e 6.0 and 6.1.1 throw here on turn cards
function associatedActivity(message) {
  try {
    return message?.getAssociatedActivity?.() ?? null;
  } catch {
    return null;
  }
}

function attachDamageContext(message, html) {
  const applications = html.querySelectorAll("damage-application");
  if (!applications.length || !associatedActivity(message)) return;
  for (const application of applications) {
    if (damageApplications.has(application) || typeof application.getTargetOptions !== "function") continue;
    const getTargetOptions = application.getTargetOptions;
    application.getTargetOptions = function (...args) {
      const options = getTargetOptions.apply(this, args);
      options.originatingMessage ??= message;
      return options;
    };
    damageApplications.add(application);
  }
}

function damageTotal(damages, ignoredTypes = new Set()) {
  if (!Array.isArray(damages) || damages.some(part => !Number.isFinite(part.value))) return NaN;
  const summary = Number.isFinite(damages.amount);
  let total = summary ? Math.min(0, damages.tempMax ?? 0) : 0, excluded = 0;
  for (const part of damages) {
    if (part.type === "temphp" || (summary && part.type === "maximum")) continue;
    total += part.value;
    if (part.value > 0 && ignoredTypes.has(part.type)) excluded += part.value;
  }
  const offset = summary ? damages.amount - Math.trunc(total) : 0;
  return Math.trunc(total - excluded) + offset;
}

const floorUpdates = new WeakMap();
const floorUpdateClasses = new WeakSet();

function queueFloorConcentration(actor, updates, damages, options) {
  const amount = Math.trunc(damages.reduce((sum, part) => sum
    + (part.value > 0 && !["temphp", "maximum"].includes(part.type) ? part.value : 0), 0));
  const context = { actor, amount, concentrationCheck: options.dnd5e?.concentrationCheck };
  floorUpdates.set(updates, context);
  queueMicrotask(() => { if (floorUpdates.get(updates) === context) floorUpdates.delete(updates); });
}

function prepareFloorConcentration(actor, changed, options) {
  const context = options.encounterForge?.hpFloor;
  if (context?.actor !== actor.uuid || changed.system?.attributes?.hp?.value !== 1 || !options.dnd5e?.hp) return;
  context.previousHP = options.dnd5e.hp;
  // dnd5e 4.0 ignores the concentrationCheck update option
  delete options.dnd5e.hp;
}

function finishFloorConcentration(actor, changed, options, userId) {
  const context = options.encounterForge?.hpFloor;
  if (context?.actor !== actor.uuid || !context.previousHP || options.isRest || options.isAdvancement) return;
  const hp = actor.system.attributes.hp, previous = context.previousHP;
  const changes = { hp: hp.value - previous.value, temp: (hp.temp ?? 0) - (previous.temp ?? 0) };
  changes.total = changes.hp + changes.temp;
  const changedHP = Number.isInteger(changes.total) && changes.total !== 0;
  if (changedHP) actor._displayTokenEffect(changes);
  if (userId === game.user.id && hp.value > 0 && context.amount > 0 && context.concentrationCheck !== false
    && options.dnd5e?.concentrationCheck !== false && !game.settings.get("dnd5e", "disableConcentration")) {
    actor.challengeConcentration({ dc: actor.getConcentrationDC(context.amount) })
      .catch(error => console.error("Encounter Forge | Concentration request failed", error));
  }
  if (changedHP) Hooks.callAll(changes.total < 0 ? "dnd5e.damageActor" : "dnd5e.healActor", actor, changes, changed, userId);
}

function installFloorConcentration() {
  const prototype = CONFIG.Actor.documentClass.prototype;
  if (floorUpdateClasses.has(prototype)) return;
  const update = prototype.update;
  prototype.update = function (...args) {
    const [data, options = {}] = args, context = floorUpdates.get(data);
    if (context?.actor === this) {
      floorUpdates.delete(data);
      if (data["system.attributes.hp.value"] === 1) {
        args[1] = { ...options, dnd5e: { ...options.dnd5e }, diff: false,
          encounterForge: { ...options.encounterForge, hpFloor: { actor: this.uuid, amount: context.amount,
            concentrationCheck: context.concentrationCheck } } };
      }
    }
    return update.apply(this, args);
  };
  floorUpdateClasses.add(prototype);
  Hooks.on("preUpdateActor", prepareFloorConcentration);
  Hooks.on("updateActor", finishFloorConcentration);
}

const effectRegistries = new WeakSet();

function installEffectRegistryCleanup() {
  const registry = foundry.documents.ActiveEffect?.registry;
  if (!registry || effectRegistries.has(registry)) return;
  const removeEffect = effect => { registry.delete(effect); };
  const removeParent = parent => {
    if (typeof registry.deleteFromParent === "function") { registry.deleteFromParent(parent); return; }
    for (const effect of parent.effects) removeEffect(effect);
    if (parent.documentName === "Actor") for (const item of parent.items) removeParent(item);
  };
  const removeToken = token => {
    if (token.actorLink || token.isLazyDelta) return;
    const actor = token.delta?.syntheticActor;
    if (actor) removeParent(actor);
  };
  // early v14 leaves deleted effects registered for expiry
  if (typeof registry.deleteFromParent !== "function") {
    Hooks.on("deleteActiveEffect", removeEffect);
    Hooks.on("deleteItem", removeParent);
    Hooks.on("deleteActor", removeParent);
    Hooks.on("deleteToken", removeToken);
  }
  // scene deletion skips embedded token deletion callbacks
  Hooks.on("deleteScene", scene => { for (const token of scene.tokens) removeToken(token); });
  effectRegistries.add(registry);
}

function recoverLegendaryResistance(actor, result, config) {
  if (actor.type !== "npc" || !actor.flags?.["encounter-forge"]?.legendaryResistance
    || !(config.recoverLongRestResources ?? (config.type === "long"))) return;
  const resource = actor.system?.resources?.legres;
  if (!resource || !(resource.max > 0)) return;
  const field = resource.spent !== undefined ? "spent" : "value";
  result.updateData[`system.resources.legres.${field}`] = resource.spent !== undefined ? 0 : resource.max;
}

function conditionDuration(expires) {
  if (expires === "one-minute") return { seconds: 60, rounds: 10 };
  const expiry = { "source-next-start": "sourceStart", "target-next-start": "targetStart", "target-next-end": "targetEnd" }[expires];
  return expiry && CONFIG.ActiveEffect?.documentClass?.PSEUDO_EXPIRIES?.has(expiry)
    ? { value: null, units: "turns", expiry } : {};
}

function nativeSaveProfile() {
  const [major, minor] = String(game.system.version).split(".").map(Number);
  if (!Number.isInteger(major) || !Number.isInteger(minor) || major < 4 || major > 6) return null;
  // dnd5e 5.3 halves resisted damage types separately before adding them
  return major > 5 || (major === 5 && minor >= 3) ? "native-resistance" : "native-total";
}

function effectChanges(changes) {
  if (CONST.ACTIVE_EFFECT_CHANGE_TYPES) return { system: { changes: changes.map(({ key, type, value }) => ({ key, type, value })) } };
  return { changes: changes.map(({ key, type, value }) => ({ key, mode: CONST.ACTIVE_EFFECT_MODES[type.toUpperCase()], value: String(value) })) };
}

function escapeHTML(text) {
  const value = String(text ?? "");
  return foundry.utils.escapeHTML ? foundry.utils.escapeHTML(value) : Handlebars.escapeExpression(value);
}

function hostileNameDisplay(disposition) {
  if (disposition !== CONST.TOKEN_DISPOSITIONS.HOSTILE) return {};
  if (game.settings.settings.has("core.defaultToken") && game.settings.get("core", "defaultToken")?.displayName !== undefined) return {};
  return { displayName: CONST.TOKEN_DISPLAY_MODES.OWNER_HOVER };
}

function nativeAreaGeometry() {
  return { coneAngle: CONFIG.MeasuredTemplate.defaults.angle, coneShape: game.settings.get("core", "coneTemplateType") };
}

export { escapeHTML, effectChanges, hostileNameDisplay, nativeAreaGeometry, nativeSaveProfile, applyDamageResistance, associatedActivity, attachDamageContext, damageTotal, queueFloorConcentration, installFloorConcentration, installEffectRegistryCleanup, conditionDuration, recoverLegendaryResistance };
