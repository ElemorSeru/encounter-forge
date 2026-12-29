import { saveDistribution, saveBonusDistribution, preparedSaveDistribution } from "./save-distribution.js";

const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];

export function combatDefenses(actor) {
  const saves = { ...actor.saves }, defense = { ac: actor.ac, saves };
  if (actor.preparedSaves !== undefined) {
    if (!actor.preparedSaves || Object.getPrototypeOf(actor.preparedSaves) !== Object.prototype
      || !Object.keys(actor.preparedSaves).length) throw new Error("Invalid prepared saving throws");
    defense.saveRolls = Object.fromEntries(Object.entries(actor.preparedSaves).map(([ability, profile]) => {
      if (!ABILITIES.includes(ability) || Object.hasOwn(saves, ability)) throw new Error("Ambiguous prepared saving throw");
      return [ability, preparedSaveDistribution(profile)];
    }));
  }
  return defense;
}

function nativeSave(actor, key, ability) {
  const Field = globalThis.dnd5e?.dataModels?.shared?.D20RollModificationField, prof = ability.save?.prof;
  if (!prof || typeof Field?.combineFields !== "function") return null;
  const data = actor.getRollData({ roll: true });
  Object.assign(data.roll ??= {}, { ability: key, proficient: prof.multiplier >= 1, type: "ability" });
  const { bonus, advantage, disadvantage, maximum, minimum } = Field.combineFields(actor.system,
    [`abilities.${key}.save.roll`, "rolls.ability.save"], { rules: { category: "save", actor, rollData: data } });
  const built = CONFIG.Dice.D20Roll.constructParts({ mod: ability.mod, prof: prof.hasProficiency ? prof.term : null, ruleBonus: bonus,
    cover: key === "dex" ? actor.system.attributes.ac.cover : null }, data);
  actor.addConditionRollReduction(built.parts, built.data);
  return { ...built, rules: { advantage: Number(!!advantage) - Number(!!disadvantage),
    minimum: Number.isFinite(minimum) ? minimum : 1, maximum: Number.isFinite(maximum) ? maximum : 20 } };
}

function saveParts(actor, key, ability) {
  const data = actor.getRollData();
  if (CONFIG.Dice.D20Roll.constructParts) return CONFIG.Dice.D20Roll.constructParts({
    mod: ability.mod, prof: ability.saveProf.hasProficiency ? ability.saveProf.term : null,
    [`${key}SaveBonus`]: ability.bonuses?.save, saveBonus: actor.system.bonuses?.abilities?.save,
    cover: key === "dex" ? actor.system.attributes.ac.cover : null
  }, data);
  const parts = ["@mod"]; data.mod = ability.mod;
  if (ability.saveProf.hasProficiency) { parts.push("@prof"); data.prof = ability.saveProf.term; }
  for (const [name, bonus] of [[`${key}SaveBonus`, ability.bonuses?.save], ["saveBonus", actor.system.bonuses?.abilities?.save]]) {
    if (!bonus) continue;
    parts.push("@" + name); data[name] = Roll.replaceFormulaData(bonus, data);
  }
  return { parts, data };
}

export function readActorDefenses(actor) {
  const errors = [], formulas = {}, options = {}, saveRolls = {}, preparedSaves = {};
  const ac = actor.system?.attributes?.ac?.value;
  if (!Number.isFinite(ac)) errors.push("Missing prepared AC");
  for (const key of ABILITIES) {
    try {
      const ability = actor.system.abilities[key];
      const native = Number.isFinite(ability?.mod) ? nativeSave(actor, key, ability) : null;
      if (!native && (!Number.isFinite(ability?.mod) || !ability.saveProf)) throw new Error("Missing prepared saving throw data");
      const { parts, data } = native ?? saveParts(actor, key, ability);
      if (!native) actor.addRollExhaustion(parts, data);
      const formula = Roll.replaceFormulaData(parts.join(" + "), data, { missing: 0 });
      const roll = ability.save?.roll;
      const rules = { advantage: native?.rules.advantage ?? roll?.mode ?? 0, rerollOne: actor.getFlag("dnd5e", "halflingLucky") === true,
        minimum: native?.rules.minimum ?? roll?.min ?? 1, maximum: native?.rules.maximum ?? roll?.max ?? 20 };
      if (rules.rerollOne && rules.advantage && game.system.version !== "5.1.10") {
        throw new Error("Lucky with advantage or disadvantage needs a reviewed native reroll policy");
      }
      // dnd5e reads an ability's own save roll options from 5.1
      const [major, minor] = game.system.version.split(".").map(Number);
      if ((major < 5 || (major === 5 && minor < 1)) && (rules.advantage || rules.minimum !== 1 || rules.maximum !== 20)) {
        throw new Error("This system doesn't apply prepared saving-throw roll options");
      }
      formulas[key] = formula; options[key] = rules;
      saveRolls[key] = saveDistribution(formula, rules);
      preparedSaves[key] = { bonus: saveBonusDistribution(formula), ...rules };
    } catch (error) { errors.push(`${key}: ${error.message}`); }
  }
  return { defense: errors.length ? null : { ac, saveRolls }, preparedSaves: errors.length ? null : preparedSaves, errors, formulas, options,
    conditions: [...(actor.statuses || [])],
    limitations: ["Prepared AC and saving throws only", "Roll hooks and dialog choices aren't executed",
      "Conditional features, defensive reactions and damage mitigation require encounter context",
      "Conditions that alter targeting, hit behavior or automatic saving throw outcomes aren't resolved"] };
}
