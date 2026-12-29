import { combatActivity } from "./activity-combat.mjs";
import { damageTypes } from "./damage-parts.mjs";

const EXTRA_ATTACKS = { "extra-attack": 2, "two-extra-attacks": 3, "three-extra-attacks": 4 };

export function characterAttacks(snapshot) {
  const features = snapshot.items.filter(item => item.type === "feat" && EXTRA_ATTACKS[item.identifier]);
  let attacks = Math.max(1, ...features.map(item => EXTRA_ATTACKS[item.identifier]));
  if (features.some(item => item.identifier === "extra-attack" && item.rules !== "2024")) {
    const fighter = snapshot.items.find(item => item.type === "class" && item.identifier === "fighter")?.levels ?? 0;
    attacks = Math.max(attacks, fighter >= 20 ? 4 : fighter >= 11 ? 3 : 2);
  }
  return attacks;
}

export function combatCharacter(snapshot, { edition, selections, routines, bonusTiming = "after" }) {
  if (snapshot.type !== "character" || snapshot.errors.length || snapshot.defenses.errors.length || !snapshot.preparedInitiative) {
    throw new Error("Character has incomplete prepared inputs");
  }
  if (!["2014", "2024"].includes(edition) || !["before", "after"].includes(bonusTiming)
    || !Array.isArray(selections) || !selections.length || !Array.isArray(routines) || !routines.length) throw new Error("Invalid character turn choices");
  const actions = [], resources = {}, sources = [], unmodeled = [];
  for (const selected of selections) {
    if (!selected || Object.keys(selected).some(key => !["id", "itemId", "activityId", "slot", "targets", "when", "variant", "targetHPFractionAtMost"].includes(key))) throw new Error("Unknown character action choice");
    const { itemId, activityId, when, targetHPFractionAtMost, ...options } = selected;
    const compiled = combatActivity(snapshot, itemId, activityId, options);
    if (actions.some(action => action.id === compiled.action.id)) throw new Error("Character actions need unique IDs");
    if (when !== undefined) compiled.action.when = structuredClone(when);
    if (targetHPFractionAtMost !== undefined) {
      if (compiled.action.kind !== "heal" || !Number.isFinite(targetHPFractionAtMost) || targetHPFractionAtMost < 0 || targetHPFractionAtMost > 1) {
        throw new Error("Invalid healing target policy");
      }
      compiled.action.targetHPFractionAtMost = targetHPFractionAtMost;
    }
    for (const [key, value] of Object.entries(compiled.resources)) {
      if (Object.hasOwn(resources, key) && resources[key] !== value) throw new Error("Character resource snapshots disagree");
      resources[key] = value;
    }
    actions.push(compiled.action); sources.push({ id: compiled.action.id, ...compiled.source });
  }
  const attacks = characterAttacks(snapshot);
  for (const routine of routines) {
    if (!Array.isArray(routine) || !routine.length || new Set(routine).size !== routine.length) throw new Error("Invalid character routine");
    const entries = routine.map(id => actions.find(action => action.id === id));
    if (entries.some(action => !action || action.activation !== "action") || entries.length > attacks
      || (entries.length > 1 && entries.some(action => action.kind !== "attack" || action.spell))) throw new Error("Routine exceeds the character's reviewed action budget");
    const loading = new Set();
    for (const action of entries) {
      const item = snapshot.items.find(row => row.id === sources.find(source => source.id === action.id).itemId);
      if (item.type !== "weapon" || !item.properties.includes("lod")) continue;
      if (loading.has(item.id)) throw new Error("Loading limits this weapon to one attack per action");
      loading.add(item.id);
    }
  }
  const hp = snapshot.hp.effectiveMax ?? (snapshot.hp.max + (snapshot.hp.tempmax ?? 0));
  if (!Number.isFinite(hp) || hp <= 0 || !Number.isFinite(snapshot.hp.value) || snapshot.hp.value < 0 || snapshot.hp.value > hp
    || !Number.isFinite(snapshot.hp.temp ?? 0) || (snapshot.hp.temp ?? 0) < 0) throw new Error("Invalid prepared character HP");
  const combat = { id: snapshot.id, side: "party", edition, hp, currentHP: snapshot.hp.value, tempHP: snapshot.hp.temp ?? 0,
    ac: snapshot.defenses.defense.ac, preparedSaves: structuredClone(snapshot.defenses.preparedSaves),
    preparedInitiative: structuredClone(snapshot.preparedInitiative), actions, resources, routines: structuredClone(routines), bonusTiming,
    deathRule: "character", dead: snapshot.defenses.conditions.includes("dead") };
  for (const [key, field] of [["di", "immunities"], ["dr", "resistances"], ["dv", "vulnerabilities"], ["ci", "conditionImmunities"]]) {
    const trait = snapshot.traits[key];
    if (!trait || !Array.isArray(trait.value)) throw new Error("Missing prepared character defenses");
    if (trait.custom || trait.bypasses?.length || (key !== "ci" && trait.value.some(value => !damageTypes.has(value)))) {
      unmodeled.push(`${key}: conditional or custom defense`);
    } else combat[field] = [...trait.value];
  }
  if (Object.values(snapshot.traits.dm?.amount || {}).some(value => value !== 0 && value !== "0" && value !== "")) unmodeled.push("Damage reduction");
  if (snapshot.hp.dt) unmodeled.push("Damage threshold");
  for (const condition of snapshot.defenses.conditions) if (condition !== "dead") unmodeled.push(`Initial condition: ${condition}`);
  for (const effect of snapshot.effects) {
    if (effect.disabled || effect.suppressed) continue;
    const duration = effect.duration;
    if (duration?.expired || duration?.expiry || [duration?.remaining, duration?.rounds, duration?.turns, duration?.seconds, duration?.value].some(Number.isFinite)) {
      unmodeled.push(`${effect.uuid}: active effect timing`);
    }
  }
  const used = new Set(sources.map(row => `${row.itemId}:${row.activityId}`));
  for (const activity of snapshot.activities) if (!used.has(`${activity.itemId}:${activity.id}`)) unmodeled.push(`${activity.itemId}:${activity.id}: unselected activity`);
  for (const item of snapshot.items) if (["feat", "species", "race", "class", "subclass"].includes(item.type)
    && !(item.type === "feat" && EXTRA_ATTACKS[item.identifier])) unmodeled.push(`${item.id}: ${item.identifier || item.name} feature policy`);
  for (const feature of Object.keys(snapshot.flags)) unmodeled.push(`Character flag: ${feature}`);
  for (const item of snapshot.items) if (item.type === "weapon" && item.properties.includes("lod")) unmodeled.push(`${item.id}: Loading overrides need feature handling`);
  if (snapshot.traits.weaponProf?.mastery?.value?.length) unmodeled.push("Weapon mastery choices");
  return { combat, sources, unmodeled, requirements: [
    "Review selected spell and feature semantics, target access and native d20 options",
    "Resolve active-effect timing without applying prepared bonuses twice",
    "Complete character features and resource policies before adopting a fit"
  ] };
}
