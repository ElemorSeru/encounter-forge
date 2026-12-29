import { getProfBonus, CR_XP_MAP, crToNumber, crToDisplay, dcStatOf, saveDC } from "./cr-engine.js";
import { shiftValues } from "./solo-boss.js";
import { importSpellItem, buildSpellcastingDesc } from "./spell-engine.js";
import { calibratedDamage } from "./combat-estimator.js";
import { spellDamageParts, spellAttackCount } from "./spell-damage.js";
import { spellAreaTarget } from "./spell-area.js";
import { nonmagicalAttackResistance } from "./conditional-defenses.js";
import { zeroHPProtection } from "./hp-floor.js";
import { mobDamageFormula } from "./minions.js";
import { conditionDuration, hostileNameDisplay } from "./compat.js";
import { shiftSheet, lastStandSheet } from "./boss-shifts.js";
import {
  VALID_DAMAGE_TYPES,
  resolveFeatureDamage
} from "./utils.js";

export { VALID_DAMAGE_TYPES };

const DAMAGE_FOLDERS = {
  acid: ["icons/magic/acid", "icons/magic/nature"],
  bludgeoning: ["icons/weapons/hammers", "icons/weapons"],
  cold: ["icons/magic/water", "icons/magic/frost"],
  fire: ["icons/magic/fire", "icons/magic/fire"],
  force: ["icons/magic/force", "icons/magic/symbols"],
  lightning: ["icons/magic/lightning", "icons/magic/air"],
  necrotic: ["icons/magic/death", "icons/magic/dark"],
  piercing: ["icons/weapons/spears", "icons/weapons"],
  poison: ["icons/magic/poison", "icons/magic/nature"],
  psychic: ["icons/magic/perception", "icons/magic/scrying"],
  radiant: ["icons/magic/light", "icons/magic/holy"],
  slashing: ["icons/creatures/claws", "icons/weapons/swords"],
  thunder: ["icons/magic/sonic", "icons/magic/air"]
};

const CATEGORY_FOLDERS = {
  defensive: ["icons/equipment/shield", "icons/magic/protect"],
  offensive: ["icons/weapons/swords", "icons/weapons"],
  movement: ["icons/magic/movement", "icons/magic/wind"],
  senses: ["icons/magic/perception", "icons/magic/scrying"],
  passive: ["icons/magic/symbols", "icons/magic/buff"],
  reactions: ["icons/weapons/swords", "icons/weapons"],
  legendary: ["icons/magic/symbols", "icons/magic/holy"]
};

const THEME_FOLDERS = {
  beast: ["icons/creatures/mammals", "icons/creatures/wolves"],
  undead: ["icons/creatures/undead", "icons/magic/death"],
  aberration: ["icons/creatures/tentacles", "icons/creatures/eyes"],
  humanoid: ["icons/creatures/humanoids", "icons/equipment"],
  elemental: ["icons/magic/fire", "icons/magic/earth"],
  fiend: ["icons/creatures/demons", "icons/magic/dark"],
  fey: ["icons/creatures/birds", "icons/magic/nature"],
  construct: ["icons/equipment", "icons/magic/symbols"],
  dragon: ["icons/creatures/dragons", "icons/creatures/reptiles"],
  monstrosity: ["icons/creatures/reptiles", "icons/creatures/mammals"],
  any: ["icons/creatures/mammals", "icons/creatures"]
};

const _folderCache = new Map();

function filePickerSource(folderPath) {
  if (folderPath.startsWith("systems/") || folderPath.startsWith("modules/")) return "data";
  return "public";
}

async function browseFolderFiles(folderPath, depth = 0) {
  if (_folderCache.has(folderPath)) return _folderCache.get(folderPath);
  try {
    const FP = foundry.applications?.apps?.FilePicker?.implementation ?? FilePicker;
    const result = await FP.browse(filePickerSource(folderPath), folderPath);
    let files = (result.files || []).filter(f => /\.(webp|png|svg|jpg)$/i.test(f));

    if (files.length === 0 && depth === 0 && result.dirs?.length > 0) {
      const shuffledDirs = [...result.dirs].sort(() => Math.random() - 0.5);
      for (const dir of shuffledDirs) {
        const sub = await browseFolderFiles(dir, 1);
        files.push(...sub);
        if (files.length >= 20) break;
      }
    }

    _folderCache.set(folderPath, files);
    return files;
  } catch {
    _folderCache.set(folderPath, []);
    return [];
  }
}

async function pickIconFromFolders(folderPairs, fallbackSvg) {
  for (const folder of folderPairs) {
    const files = await browseFolderFiles(folder);
    if (files.length) return files[Math.floor(Math.random() * files.length)];
  }
  return fallbackSvg || "icons/svg/mystery-man.svg";
}

async function getActionIcon(action) {
  if (action.img) return action.img;
  const resolved = action._resolvedDamage || action.damage_fallback;
  const damageType = resolved?.[1];

  if (damageType && DAMAGE_FOLDERS[damageType]) {
    return pickIconFromFolders(DAMAGE_FOLDERS[damageType], "icons/svg/combat.svg");
  }
  if (action.action_type === "save") return pickIconFromFolders(CATEGORY_FOLDERS.defensive, "icons/svg/shield.svg");
  if (action.action_type === "util") return "icons/svg/mystery-man.svg";
  return pickIconFromFolders(["icons/weapons/swords", "icons/weapons"], "icons/svg/combat.svg");
}

async function getTraitIcon(trait) {
  const folders = CATEGORY_FOLDERS[trait.category];
  if (folders) return pickIconFromFolders(folders, "icons/svg/mystery-man.svg");
  return "icons/svg/mystery-man.svg";
}

async function getThemeImage(theme) {
  const systemId = game.system.id;
  const typeSlug = (theme && theme !== "any") ? theme : "";

  const systemPaths = typeSlug
    ? [`systems/${systemId}/tokens/${typeSlug}`, `systems/${systemId}/tokens`]
    : [`systems/${systemId}/tokens`];

  const corePaths = THEME_FOLDERS[theme] || THEME_FOLDERS.any;

  return pickIconFromFolders([...systemPaths, ...corePaths], "icons/svg/mystery-man.svg");
}

async function buildConditionEffect(effectDef) {
  const effectId = foundry.utils.randomID();
  const statuses = Array.isArray(CONFIG.statusEffects) ? CONFIG.statusEffects : Object.values(CONFIG.statusEffects ?? {});
  // fromStatusEffect throws on unknown custom status ids
  const known = statuses.some(status => status?.id === effectDef.condition);
  const source = known ? (await ActiveEffect.implementation.fromStatusEffect(effectDef.condition)).toObject() : {
    name: effectDef.condition.charAt(0).toUpperCase() + effectDef.condition.slice(1),
    img: "icons/svg/mystery-man.svg", statuses: [effectDef.condition], changes: [], flags: {}
  };
  return {
    ...source,
    _id: effectId,
    transfer: false,
    disabled: false,
    duration: {
      rounds: effectDef.duration === "minute" ? 10 : 1,
      turns: 0,
      seconds: 0,
      startRound: null,
      startTime: null,
      startTurn: null
    }
  };
}

function formatDesc(text, dc, profBonus, damage = "") {
  return (text || "")
    .replace(/\{dc\}/g, dc)
    .replace(/\{prof\}/g, profBonus)
    .replace(/\{damage\}/g, damage);
}

function damageTypeSet(typeStr) {
  if (typeStr && VALID_DAMAGE_TYPES.has(typeStr)) return [typeStr];
  return [];
}

const VALID_DENOMINATIONS = new Set([2, 3, 4, 6, 8, 10, 12, 20, 100]);

const ATTACK_ACTION_TYPES = new Set(["mwak", "rwak", "msak", "rsak"]);
const RECHARGE_ON = { "5-6": "5", "5": "5", "6": "6" };

function rechargeActivityData(recharge) {
  const on = RECHARGE_ON[recharge];
  if (!on) return null;
  return {
    uses: { spent: 0, max: "1", recovery: [{ period: "recharge", type: "recoverAll", formula: on }] },
    consumption: {
      spellSlot: true,
      targets: [{ type: "activityUses", target: "", value: "1", scaling: { mode: "", formula: "" } }],
      scaling: { allowed: false, max: "" }
    }
  };
}

function applyRecharge(activities, recharge) {
  const data = rechargeActivityData(recharge);
  const activity = data && Object.values(activities ?? {})[0];
  if (activity) Object.assign(activity, data);
  return activities;
}

const SPELL_SCHOOL_CODES = {
  abjuration: "abj", conjuration: "con", divination: "div", enchantment: "enc",
  evocation: "evo", illusion: "ill", necromancy: "nec", transmutation: "trs"
};

// dnd5e authors monster attacks as natural weapons carrying their own base damage
function buildNaturalWeaponItem({ name, icon, desc, activities, builtEffect, addModifier = true }) {
  const activity = Object.values(activities)[0];
  const parts = activity?.damage?.parts;
  // dnd5e always adds @mod to a weapon's base damage
  const base = addModifier && Array.isArray(parts) && parts.length ? parts.shift() : null;
  if (!addModifier && activity?.damage) activity.damage.includeBase = false;

  return {
    name,
    type: "weapon",
    img: icon,
    system: {
      description: { value: `<p>${desc}</p>` },
      type: { value: "natural", baseItem: "" },
      equipped: true,
      proficient: 1,
      ...(base ? { damage: { base } } : {}),
      activities
    },
    effects: builtEffect ? [builtEffect] : []
  };
}

function buildDamagePart(formula, damageType, includeModifier = false) {
  const types = damageTypeSet(damageType);

  const parsed = (formula ?? "").match(/^\s*(\d+)d(\d+)\s*$/i);
  if (parsed && VALID_DENOMINATIONS.has(Number(parsed[2]))) {
    return {
      number: Number(parsed[1]),
      denomination: Number(parsed[2]),
      bonus: includeModifier ? "@mod" : "",
      types,
      custom: { enabled: false, formula: "" },
      scaling: { mode: "", number: null, formula: "" }
    };
  }

  const fullFormula = includeModifier ? `${formula} + @mod` : (formula || "");
  return {
    number: null,
    denomination: null,
    bonus: "",
    types,
    custom: { enabled: true, formula: fullFormula },
    scaling: { mode: "", number: null, formula: "" }
  };
}

// dnd5e derives NPC proficiency from the sheet's CR
function attackBonus(action, creatureData) {
  const planned = creatureData.stats?.prof;
  const drift = Number.isFinite(planned) ? planned - getProfBonus(creatureData.cr) : 0;
  const bonus = drift - (action.hit_penalty ?? 0);
  return bonus ? String(bonus) : "";
}

function buildAttackActivity(action, creatureData, activationType = "action", activationValue = 1, effectRefs = []) {
  const actId = foundry.utils.randomID();
  const isRanged = ["rwak", "rsak"].includes(action.action_type);
  const isSpell = ["rsak", "msak"].includes(action.action_type);
  // spells set their own ability and damage rule
  const ability = action.attack_ability ?? ((action.uses_dex || isRanged) ? "dex" : "str");
  const addModifier = action.add_modifier ?? true;

  const resolved = action._resolvedDamage || action.damage_fallback || ["1d6", "bludgeoning"];
  const [perHit, damageType] = resolved;
  const formula = creatureData.mob ? mobDamageFormula(perHit) : perHit;

  return {
    [actId]: {
      _id: actId,
      type: "attack",
      activation: { type: activationType, value: activationValue, condition: "" },
      duration: { value: "", units: "inst", special: "" },
      range: {
        value: action.range || (isRanged ? 60 : 5),
        units: "ft",
        special: ""
      },
      target: {
        affects: { count: "1", type: "creature", choice: false, special: "" },
        template: { count: "", contiguous: false, type: "", size: "", width: "", height: "", units: "" },
        prompt: true
      },
      effects: effectRefs,
      uses: { spent: 0, max: "", recovery: [] },
      attack: {
        ability,
        bonus: attackBonus(action, creatureData),
        flat: false,
        critical: { threshold: null },
        type: {
          value: isRanged ? "ranged" : "melee",
          classification: isSpell ? "spell" : "weapon"
        }
      },
      damage: {
        critical: { bonus: "" },
        includeBase: true,
        parts: [buildDamagePart(formula, damageType, addModifier)]
      }
    }
  };
}

function buildSaveActivity(action, dc, saveAbility = "wis", activationType = "action", activationValue = 1, effectRefs = []) {
  const actId = foundry.utils.randomID();
  const resolved = action._resolvedDamage || action.damage_fallback;
  const [formula] = resolved || ["", ""];
  const parts = action._resolvedDamageParts || (resolved ? [resolved] : []);
  const hasDamage = action._resolvedDamageParts ? parts.some(part => part[0] !== "0") : formula && formula !== "0";

  return {
    [actId]: {
      _id: actId,
      type: "save",
      activation: { type: activationType, value: activationValue, condition: "" },
      duration: { value: "", units: "inst", special: "" },
      range: {
        value: action.range_units === "self" ? null : action.range || 30,
        units: action.range_units || "ft",
        special: ""
      },
      target: {
        affects: { count: "", type: "creature", choice: false, special: "" },
        template: { count: action.area ? "1" : "", contiguous: false, type: action.area?.type || "",
          size: String(action.area?.size ?? ""), width: "", height: "", units: action.area ? "ft" : "" },
        prompt: true
      },
      effects: effectRefs,
      uses: { spent: 0, max: "", recovery: [] },
      save: {
        ability: [saveAbility],
        dc: { calculation: "", formula: String(dc) }
      },
      damage: {
        onSave: action.on_save || "half",
        parts: hasDamage ? parts.map(([damage, type]) => buildDamagePart(damage, type, false)) : []
      }
    }
  };
}

function buildUtilityActivity(activationType = "action", activationValue = 1) {
  const actId = foundry.utils.randomID();
  return {
    [actId]: {
      _id: actId,
      type: "utility",
      activation: { type: activationType, value: activationValue, condition: "" },
      duration: { value: "", units: "inst", special: "" },
      range: { value: null, units: "", special: "" },
      target: {
        affects: { count: "", type: "", choice: false, special: "" },
        template: { count: "", contiguous: false, type: "", size: "", width: "", height: "", units: "" },
        prompt: false
      },
      effects: [],
      uses: { spent: 0, max: "", recovery: [] }
    }
  };
}

function buildLegendaryActivity(cost = 1) {
  const actId = foundry.utils.randomID();
  return {
    [actId]: {
      _id: actId,
      type: "utility",
      activation: { type: "legendary", value: cost, condition: "" },
      duration: { value: "", units: "inst", special: "" },
      range: { value: null, units: "", special: "" },
      target: {
        affects: { count: "", type: "", choice: false, special: "" },
        template: { count: "", contiguous: false, type: "", size: "", width: "", height: "", units: "" },
        prompt: false
      },
      effects: [],
      uses: { spent: 0, max: "", recovery: [] }
    }
  };
}

function buildLairActivity() {
  const actId = foundry.utils.randomID();
  return {
    [actId]: {
      _id: actId,
      type: "utility",
      activation: { type: "lair", value: 1, condition: "" },
      duration: { value: "", units: "inst", special: "" },
      range: { value: null, units: "", special: "" },
      target: {
        affects: { count: "", type: "", choice: false, special: "" },
        template: { count: "", contiguous: false, type: "", size: "", width: "", height: "", units: "" },
        prompt: false
      },
      effects: [],
      uses: { spent: 0, max: "", recovery: [] }
    }
  };
}

async function buildActionItem(action, creatureData) {
  const { profBonus, stats } = creatureData;
  const dc = saveDC(profBonus, stats, dcStatOf(action));
  const desc = formatDesc(action.description, dc, profBonus, (action._resolvedDamage || action.damage_fallback)?.[0]);

  const activation = action.activation_type || "action";
  const activationValue = activation === "special" ? 0 : 1;
  const isSave = action.action_type === "save";
  const isUtil = action.action_type === "util";

  const builtEffect = action.effect?.condition ? await buildConditionEffect(action.effect) : null;
  if (builtEffect && action.effect.expires) {
    builtEffect.description = `<p>${desc}</p>`;
    builtEffect.duration = conditionDuration(action.effect.expires);
  }
  const saveOnHit = ATTACK_ACTION_TYPES.has(action.action_type) && action.effect?.save_on_hit;
  const effects = builtEffect ? [builtEffect] : [];
  if (isSave) for (const condition of action.control?.conditions || []) {
    const effect = await buildConditionEffect({ condition });
    effect.description = `<p>${desc}</p>`;
    effect.duration = conditionDuration(action.control.expires);
    effects.push(effect);
  }
  const effectRefs = effects.map(effect => ({ _id: effect._id }));

  const [built, icon] = await Promise.all([
    isSave ? buildSaveActivity(action, dc, action.effect?.save_stat || action.save_stat || "wis", activation, activationValue, effectRefs)
    : !isUtil ? buildAttackActivity(action, creatureData, activation, activationValue, saveOnHit ? [] : effectRefs)
    : buildUtilityActivity(activation, activationValue),
    getActionIcon(action)
  ]);
  if (saveOnHit) {
    const rider = buildSaveActivity({ range: action.range || 5, on_save: "none" }, dc, action.effect.save_stat, "special", 0, effectRefs);
    const save = Object.values(rider)[0];
    save.activation.condition = desc;
    save.target.affects.count = "1";
    Object.assign(built, rider);
  }
  const activities = applyRecharge(built, action.recharge);
  const dailyUses = action.daily_uses;
  if (dailyUses) for (const activity of Object.values(activities)) {
    activity.consumption = { spellSlot: false, targets: [{ type: "itemUses", target: "", value: "1", scaling: { mode: "", formula: "" } }],
      scaling: { allowed: false, max: "" } };
  }

  if (["mwak", "rwak"].includes(action.action_type)) {
    return buildNaturalWeaponItem({ name: action.name, icon, desc, activities, builtEffect, addModifier: action.add_modifier ?? true });
  }

  return {
    name: action.name,
    type: "feat",
    img: icon,
    system: {
      description: { value: `<p>${desc}</p>` },
      type: { value: "monster", subtype: "" },
      ...(dailyUses ? { uses: { max: String(dailyUses), spent: 0, recovery: [{ period: "lr", type: "recoverAll", formula: "" }] } } : {}),
      activities
    },
    effects
  };
}

async function buildFeatureItem(trait, creatureData) {
  const { profBonus, stats } = creatureData;
  const dc = saveDC(profBonus, stats, dcStatOf(trait));
  const damage = resolveFeatureDamage(trait, creatureData);
  trait = { ...trait, _resolvedDamage: damage };
  const damageType = damage?.[1] || "";
  const damageKey = `ENCOUNTERFORGE.Generated.DamageType.${damageType}`;
  const damageLabel = game.i18n.has(damageKey) ? game.i18n.localize(damageKey) : damageType;
  const desc = formatDesc(trait.description, dc, profBonus, damage?.[0]).replace(/\{damageType\}/g, damageLabel);
  const icon = await getTraitIcon(trait);
  const resistance = nonmagicalAttackResistance(trait.effect);
  const preventZeroHP = zeroHPProtection(trait.effect);
  const lands = trait.control?.condition ? trait.control : trait.effect?.condition ? trait.effect : null;
  const landed = lands ? await buildConditionEffect(lands) : null;
  if (landed) {
    landed.description = `<p>${desc}</p>`;
    if (lands.expires) landed.duration = conditionDuration(lands.expires);
  }

  const legType = trait.legendary_type;
  const legCost = trait.legendary_cost ?? 1;
  const dailyUses = trait.daily_uses;
  const isAttack = ["mwak", "rwak", "msak", "rsak"].includes(trait.action_type);
  const isSave = trait.action_type === "save";

  let activationType = "action";
  let activationValue = 1;
  if (legType === "action") { activationType = "legendary"; activationValue = legCost; }
  else if (legType === "lair") { activationType = "lair"; }
  else if (legType === "resistance" || (dailyUses && trait.activation_type === "")) { activationType = ""; activationValue = null; }
  else if (trait.activation_type) { activationType = trait.activation_type; }

  let activities;
  if (isAttack) {
    activities = buildAttackActivity(trait, creatureData, activationType, activationValue);
  } else if (isSave) {
    activities = buildSaveActivity(trait, dc, trait.save_stat || "wis", activationType, activationValue, landed ? [{ _id: landed._id }] : []);
  } else if (legType === "action" || legType === "lair" || legType === "resistance" || trait.activation_type || dailyUses) {
    activities = buildUtilityActivity(activationType, activationValue);
  }

  if (dailyUses || legType === "resistance") {
    for (const activity of Object.values(activities)) {
      activity.consumption = { spellSlot: false, targets: [{
        type: legType === "resistance" ? "attribute" : "itemUses",
        target: legType === "resistance" ? "resources.legres.value" : "",
        value: "1", scaling: { mode: "", formula: "" }
      }], scaling: { allowed: false, max: "" } };
    }
  }

  return {
    name: trait.name,
    type: "feat",
    img: icon,
    ...(resistance.length || preventZeroHP.length || landed ? { effects: [...(resistance.length || preventZeroHP.length ? [{
      _id: foundry.utils.randomID(), name: trait.name, img: icon, transfer: true, disabled: false, changes: [],
      flags: { "encounter-forge": {
        ...(resistance.length ? { nonmagicalAttackResistance: resistance } : {}),
        ...(preventZeroHP.length ? { preventZeroHP } : {})
      } }
    }] : []), ...(landed ? [landed] : [])] } : {}),
    system: {
      description: { value: `<p>${desc}</p>` },
      type: { value: "monster", subtype: "" },
      ...(dailyUses && legType !== "resistance" ? { uses: { max: String(dailyUses), spent: 0,
        recovery: [{ period: "lr", type: "recoverAll", formula: "" }] } } : {}),
      ...(activities ? { activities } : {})
    }
  };
}

function regenerateClonedItemIds(itemData) {
  const clone = foundry.utils.deepClone(itemData);
  delete clone._id;

  const ids = new Map();
  for (const key of Object.keys(clone.system?.activities ?? {})) ids.set(key, foundry.utils.randomID());
  for (const effect of Array.isArray(clone.effects) ? clone.effects : []) {
    if (effect._id) ids.set(effect._id, foundry.utils.randomID());
  }

  if (clone.system?.activities) {
    const newActivities = {};
    for (const [key, activity] of Object.entries(clone.system.activities)) {
      const newId = ids.get(key);
      newActivities[newId] = { ...remapIds(activity, ids), _id: newId };
    }
    clone.system.activities = newActivities;
  }

  if (Array.isArray(clone.effects)) {
    clone.effects = clone.effects.map(effect => ({ ...remapIds(effect, ids), _id: ids.get(effect._id) ?? foundry.utils.randomID() }));
  }
  if (clone.flags) clone.flags = remapIds(clone.flags, ids);

  return clone;
}

// only swap exact ids, uuids point outside the item
function remapIds(value, ids) {
  if (typeof value === "string") return ids.get(value) ?? value;
  if (Array.isArray(value)) return value.map(v => remapIds(v, ids));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, remapIds(v, ids)]));
  }
  return value;
}

function multiattackText(actions, close) {
  const attacks = actions.filter(a => ATTACK_ACTION_TYPES.has(a.action_type) && !RECHARGE_ON[a.recharge]);
  const swaps = actions.filter(a => a.action_type === "util" && attacks.length);
  const others = actions.filter(a => !attacks.includes(a) && !swaps.includes(a));
  const locale = game.i18n.lang === "cn" ? "zh-CN" : game.i18n.lang;
  const list = new Intl.ListFormat(locale, { style: "long", type: "conjunction" });
  const names = actions => list.format(actions.map(a => a.name));
  const lines = [];
  if (attacks.length) lines.push(game.i18n.format("ENCOUNTERFORGE.Generated.MultiattackDesc", { actions: names(attacks) }));
  if (others.length) lines.push(game.i18n.format(attacks.length ? "ENCOUNTERFORGE.Generated.MultiattackAlso" : "ENCOUNTERFORGE.Generated.MultiattackUses", { actions: names(others) }));
  if (swaps.length) lines.push(game.i18n.format("ENCOUNTERFORGE.Generated.MultiattackInstead", { actions: names(swaps) }));
  const ranged = close && attacks.find(a => ["rwak", "rsak"].includes(a.action_type));
  if (ranged) lines.push(game.i18n.format("ENCOUNTERFORGE.Generated.MultiattackReplace", { close: close.name, ranged: ranged.name }));
  return lines.join(" ");
}

function bossMultiattackText(creatureData) {
  const boss = creatureData.boss, all = [...creatureData.actions, ...(creatureData.closeAction ? [creatureData.closeAction] : [])];
  const named = id => all.find(action => action.id === id)?.name;
  const attacks = boss.attackIds.map(named).filter(Boolean);
  const count = ["One", "Two", "Three"][Math.min(3, Math.max(1, boss.attacks)) - 1];
  const lines = [game.i18n.format(`ENCOUNTERFORGE.Generated.BossAttacks${count}${attacks.length > 1 ? "Mixed" : ""}`, { first: attacks[0], second: attacks[1] })];
  const control = named(boss.controlId), signature = named(boss.signatureId);
  if (control && boss.kit.swap) lines.push(game.i18n.format(boss.kit.swap > 1 ? "ENCOUNTERFORGE.Generated.BossSwapTwo" : "ENCOUNTERFORGE.Generated.BossSwapOne", { control }));
  if (signature) lines.push(game.i18n.format("ENCOUNTERFORGE.Generated.BossSignature", { signature }));
  return lines.join(" ");
}

function applyResolvedDamageToClone(itemData, resolvedDamage) {
  if (!resolvedDamage) return;
  const [formula, damageType] = resolvedDamage;
  const found = calibratedDamage(itemData);
  if (!found) return;
  if (found.base) {
    const base = itemData.system.damage.base;
    const types = damageTypeSet(damageType);
    itemData.system.damage.base = { ...base, ...buildDamagePart(formula, damageType, false), types: types.length ? types : (base.types ?? []) };
    return;
  }
  found.activity.damage.parts[0] = buildDamagePart(formula, damageType, found.activity.type === "attack");
}

function correctCloneAttacks(clone, source, creatureData) {
  const bonus = attackBonus(source, creatureData);
  for (const activity of bonus ? Object.values(clone.system?.activities ?? {}) : []) {
    if (activity.type !== "attack" || activity.attack?.flat) continue;
    activity.attack = { ...activity.attack, bonus: [activity.attack?.bonus, bonus].filter(Boolean).join(" + ") };
  }
}

function buildActionItemFromClone(action, creatureData) {
  const clone = regenerateClonedItemIds(action._fullClone);
  applyResolvedDamageToClone(clone, action._resolvedDamage);
  correctCloneAttacks(clone, action, creatureData);
  if (action.name) clone.name = action.name;
  const first = Object.values(clone.system?.activities ?? {})[0];
  if (first && !first.uses?.max) applyRecharge(clone.system.activities, action.recharge);
  return clone;
}

function buildFeatureItemFromClone(trait, creatureData) {
  const clone = regenerateClonedItemIds(trait._fullClone);
  correctCloneAttacks(clone, trait, creatureData);
  return clone;
}

async function buildSyntheticSpellItem(spell, creatureData) {
  const { profBonus, stats, spellInfo } = creatureData;
  const { spellDC } = spellInfo;
  const fb = spell.fallback || { type: "util" };
  const parts = spellDamageParts(spell);
  const attacks = spellAttackCount(spell, creatureData);
  const areaTarget = spellAreaTarget(spell);
  const [formula, damageType] = parts[0] || ["0", "force"];
  const damageKey = `ENCOUNTERFORGE.Generated.DamageType.${damageType}`;
  const damageLabel = game.i18n.has(damageKey) ? game.i18n.localize(damageKey) : damageType;
  const damageName = type => {
    const key = `ENCOUNTERFORGE.Generated.DamageType.${type}`;
    return game.i18n.has(key) ? game.i18n.localize(key) : type;
  };
  const descriptionFormula = parts.length > 1 ? parts.map(([roll, type], index) =>
    index === parts.length - 1 ? roll : `${roll} ${damageName(type)}`).join(" + ") : formula;
  const descriptionType = parts.length > 1 ? damageName(parts.at(-1)[1]) : damageLabel;
  const descriptionDamage = parts.map(([roll, type]) => `${roll} ${type}`).join(" + ");
  const saveAbility = fb.save_stat || "wis";
  const isAtWill = !!spell.cantrip;
  const usageLabel = game.i18n.localize(isAtWill ? "ENCOUNTERFORGE.Generated.UsageAtWill" : "ENCOUNTERFORGE.Generated.UsageOncePerDay");
  const usageHeader = game.i18n.localize(isAtWill ? "ENCOUNTERFORGE.Generated.UsageAtWillHeader" : "ENCOUNTERFORGE.Generated.UsageOncePerDayHeader");
  const schoolLabel = spell.school
    ? spell.school.charAt(0).toUpperCase() + spell.school.slice(1)
    : game.i18n.localize("ENCOUNTERFORGE.Generated.SchoolFallback");

  const ABILITY_KEYS = {
    str: "ENCOUNTERFORGE.Generated.Ability.Str", dex: "ENCOUNTERFORGE.Generated.Ability.Dex", con: "ENCOUNTERFORGE.Generated.Ability.Con",
    int: "ENCOUNTERFORGE.Generated.Ability.Int", wis: "ENCOUNTERFORGE.Generated.Ability.Wis", cha: "ENCOUNTERFORGE.Generated.Ability.Cha"
  };

  let activities;
  let descBody;

  if (fb.type === "attack") {
    const attackType = fb.melee ? "msak" : "rsak";
    const attackRange = fb.range ?? (fb.melee ? 5 : 60);
    const defaultDesc = game.i18n.format(
      fb.melee ? "ENCOUNTERFORGE.Generated.MeleeSpellAttackDesc" : "ENCOUNTERFORGE.Generated.RangedSpellAttackDesc",
      { formula, damageType: damageLabel }
    );
    activities = buildAttackActivity(
      { action_type: attackType, uses_dex: !fb.melee, range: attackRange, range_long: null,
        attack_ability: "spellcasting", add_modifier: fb.add_modifier === true,
        _resolvedDamage: [formula, damageType], damage_fallback: [formula, damageType] },
      creatureData, fb.activation_type || "action"
    );
    descBody = fb.description
      ? fb.description.replace("{damage}", `${formula} ${damageType}`)
      : defaultDesc;
    if (fb.attacks !== undefined) {
      const instruction = game.i18n.format("ENCOUNTERFORGE.Generated.SpellAttacks", { count: attacks });
      descBody += " " + instruction;
      const activity = Object.values(activities)[0];
      activity.description = { chatFlavor: instruction };
      activity.target.override = true;
      activity.target.affects.type = fb.target_type;
    }
  } else if (fb.type === "save") {
    const onSave = fb.on_save || (isAtWill ? "none" : "half");
    // saves with no damage still need a DC button on the sheet
    activities = buildSaveActivity(
      { _resolvedDamage: formula !== "0" ? [formula, damageType] : null,
        ...(fb.damage_parts ? { _resolvedDamageParts: parts } : {}), range: fb.range ?? 30, on_save: onSave },
      spellDC,
      saveAbility, fb.activation_type || "action"
    );
    const abilityLabel = game.i18n.localize(ABILITY_KEYS[saveAbility] ?? "ENCOUNTERFORGE.Generated.Ability.Wis");
    if (parts.some(part => part[0] !== "0")) {
      const descKey = onSave === "none" ? "ENCOUNTERFORGE.Generated.SaveWithNoSuccessDamageDesc" : "ENCOUNTERFORGE.Generated.SaveWithDamageDesc";
      const autoDesc = game.i18n.format(descKey, { dc: spellDC, ability: abilityLabel, formula: descriptionFormula, damageType: descriptionType });
      descBody = fb.description
        ? fb.description.replace("{damage}", descriptionDamage) + game.i18n.format("ENCOUNTERFORGE.Generated.SaveDamageSuffix", { dc: spellDC, ability: abilityLabel, formula: descriptionFormula, damageType: descriptionType })
        : autoDesc;
      if (fb.wounded_damage) {
        const [wounded, woundedType] = spell._resolvedWoundedDamage || fb.wounded_damage;
        const fullLabel = game.i18n.localize("ENCOUNTERFORGE.Generated.FullHP");
        const missingLabel = game.i18n.localize("ENCOUNTERFORGE.Generated.MissingHP");
        Object.values(activities)[0].name = fullLabel;
        const alternate = buildSaveActivity({ _resolvedDamage: [wounded, woundedType], range: fb.range ?? 30, on_save: onSave },
          spellDC, saveAbility, fb.activation_type || "action");
        Object.values(alternate)[0].name = missingLabel;
        Object.assign(activities, alternate);
        for (const activity of Object.values(activities)) activity.target.affects.count = "1";
        descBody = fb.description
          ? game.i18n.format("ENCOUNTERFORGE.Generated.SaveNoDamagePrefix", { dc: spellDC, ability: abilityLabel })
            + fb.description.replaceAll("{damage}", `${formula} ${damageType}`).replaceAll("{wounded_damage}", `${wounded} ${woundedType}`)
          : `${fullLabel}: ${autoDesc}<br>${missingLabel}: ${game.i18n.format(descKey, { dc: spellDC, ability: abilityLabel, formula: wounded, damageType: damageLabel })}`;
      }
    } else {
      const autoDesc = game.i18n.format("ENCOUNTERFORGE.Generated.SaveNoDamagePrefix", { dc: spellDC, ability: abilityLabel });
      descBody = fb.description
        ? autoDesc + fb.description
        : game.i18n.format("ENCOUNTERFORGE.Generated.SaveNoDamageDesc", { dc: spellDC, ability: abilityLabel });
    }
  } else {
    activities = buildUtilityActivity(fb.activation_type || "action");
    descBody = fb.description || game.i18n.format("ENCOUNTERFORGE.Generated.UtilityFallbackDesc", { school: schoolLabel, usage: usageLabel });
  }

  const description = `<p><em>${schoolLabel} (${usageHeader})</em></p><p>${descBody}</p>`;

  const range = ["touch", "self"].includes(fb.range_units) ? { value: null, units: fb.range_units, special: "" }
    : fb.range != null ? { value: fb.range, units: fb.range_units || "ft", special: "" } : null;
  if (range) for (const activity of Object.values(activities)) activity.range = { ...range };
  if (areaTarget) for (const activity of Object.values(activities)) {
    activity.target = { ...structuredClone(areaTarget), override: true, prompt: true };
  }
  castInnately(activities, isAtWill);

  const icon = damageType && DAMAGE_FOLDERS[damageType]
    ? await pickIconFromFolders(DAMAGE_FOLDERS[damageType], "icons/svg/mystery-man.svg")
    : await pickIconFromFolders(CATEGORY_FOLDERS.passive, "icons/svg/mystery-man.svg");

  const displayName = spell.name.charAt(0).toUpperCase() + spell.name.slice(1);

  return {
    name: displayName,
    type: "spell",
    img: icon,
    system: {
      description: { value: description },
      activation: { type: fb.activation_type || "action", value: 1, condition: "" },
      ...(range ? { range } : {}),
      ...(fb.rules ? { source: { rules: fb.rules } } : {}),
      properties: fb.concentration ? ["concentration"] : [],
      ...(fb.duration ? { duration: { ...fb.duration } } : {}),
      ...(fb.attacks !== undefined ? { target: { affects: { count: "1", type: fb.target_type, choice: false, special: "" } } } : {}),
      ...(fb.wounded_damage ? { target: { affects: { count: "1", type: "creature", choice: false, special: "" } } } : {}),
      ...(areaTarget ? { target: structuredClone(areaTarget) } : {}),
      level: isAtWill ? 0 : Math.min(Math.max(spell.level ?? spell.tier_min ?? 1, 1), 9),
      school: SPELL_SCHOOL_CODES[String(spell.school ?? "").toLowerCase()] ?? "evo",
      ...innateSpellSystem(isAtWill, fb.attack_scaling === "cantrip"),
      activities
    }
  };
}

// leveled spells once a day and cantrips at will
function innateSpellSystem(isAtWill, innateCantrip = false) {
  return {
    ...spellPreparation(isAtWill && !innateCantrip),
    ...(isAtWill ? {} : { uses: { max: "1", spent: 0, recovery: [{ period: "lr", type: "recoverAll", formula: "" }] } })
  };
}

// innate spells spend the daily use instead of a slot
function castInnately(activities, isAtWill) {
  for (const activity of Object.values(activities ?? {})) {
    activity.consumption = {
      spellSlot: false,
      targets: isAtWill ? [] : [{ type: "itemUses", target: "", value: "1", scaling: { mode: "", formula: "" } }],
      scaling: { allowed: false, max: "" }
    };
  }
}

// an exported spell keeps its own rules but casts like the generated ones
function buildSpellItemFromClone(spell) {
  const clone = regenerateClonedItemIds(spell._fullClone);
  const isAtWill = !!spell.cantrip;
  clone.system ??= {};
  // exports can carry either the 4.x or the 5.1+ casting field
  delete clone.system.preparation;
  delete clone.system.method;
  delete clone.system.prepared;
  Object.assign(clone.system, innateSpellSystem(isAtWill));
  castInnately(clone.system.activities, isAtWill);
  return clone;
}

// dnd5e 5.1 replaced preparation.mode with method
function spellPreparation(isAtWill) {
  const method = isAtWill ? "atwill" : "innate";
  return CONFIG.Item?.dataModels?.spell?.schema?.getField?.("method")
    ? { method, prepared: 1 }
    : { preparation: { mode: method, prepared: true } };
}

const ALL_SKILLS = [
  "acr", "ani", "arc", "ath", "dec", "his", "ins", "itm", "inv",
  "med", "nat", "prc", "prf", "per", "rel", "slt", "ste", "sur"
];

// a skill saved without an ability defaults to dex to have something as a default
function skillAbility(key) {
  return CONFIG.DND5E?.skills?.[key]?.ability ?? "dex";
}

// dnd5e 5.3 reorganized the senses field; branch on version to keep 4.x and 5.x both working
function dnd5eAtLeast(major, minor = 0) {
  const [v0, v1] = (game.system.version ?? "0.0").split(".").map(Number);
  return v0 > major || (v0 === major && v1 >= minor);
}

// dnd5e 6 movement.speeds and an AC override
function npcHasField(path) {
  return !!CONFIG.Actor?.dataModels?.npc?.schema?.getField?.(path);
}

function npcSpeeds(speeds) {
  const values = {
    walk: speeds.walk ?? 30,
    fly: speeds.fly || 0,
    swim: speeds.swim || 0,
    burrow: speeds.burrow || 0,
    climb: speeds.climb || 0
  };
  return npcHasField("attributes.movement.speeds") ? { speeds: values } : values;
}

async function resolveFolder(name) {
  if (!name) return null;
  let folder = game.folders.find(f => f.type === "Actor" && f.name === name);
  if (!folder) folder = await Folder.create({ name, type: "Actor" });
  return folder?.id ?? null;
}

async function createActor(creatureData) {
  const {
    name, cr, stats, traits, actions, closeAction,
    resistances, immunities, conditionImmunities, creatureType,
    skills, senses, solo, spellInfo, profBonus,
    img, tokenImg, disposition, folder
  } = creatureData;

  const folderName = folder ?? game.settings.get("encounter-forge", "defaultFolder") ?? "";
  const folderId = await resolveFolder(folderName);

  const xp = CR_XP_MAP[cr] ?? 0;
  const crNum = crToNumber(cr);
  const drift = Number.isFinite(stats?.prof) ? stats.prof - getProfBonus(cr) : 0;
  // dnd5e takes the spell DC from the CR on the sheet
  const spellDrift = spellInfo?.spellDC ? spellInfo.spellDC - 8 - getProfBonus(cr) - Math.floor(((stats?.[spellInfo.castingStat] ?? 10) - 10) / 2) : drift;

  const legresCount = traits
    .filter(t => t.legendary_type === "resistance")
    .reduce((max, t) => Math.max(max, t.resistance_uses ?? 0), 0);
  const hasLegActions = traits.some(t => t.legendary_type === "action");
  const legactCount = creatureData.boss?.kit?.legendaryUses || 3;
  const hasLairActions = traits.some(t => t.legendary_type === "lair");
  const boss = creatureData.boss, shiftData = boss?.shift ? { ...boss.shift, values: shiftValues(boss.shift, creatureData) } : null;
  const shift = shiftData ? shiftSheet(shiftData) : null;
  const signatureName = boss?.signatureId ? actions.find(action => action.id === boss.signatureId)?.name ?? null : null;
  const lastStand = boss?.kit?.lastStand ? lastStandSheet(signatureName) : null;
  const fractureItem = async targets => {
    const item = await buildFeatureItem({ id: "boss_mind_fracture", name: game.i18n.localize("ENCOUNTERFORGE.Shift.MindFracture.Name"),
      description: [game.i18n.localize(`ENCOUNTERFORGE.Shift.MindFracture.Option${targets > 1 ? "Two" : ""}`),
        ...(boss.kit.leader ? [] : [game.i18n.localize("ENCOUNTERFORGE.Shift.MindFracture.Once")])].join(" "),
      action_type: "save", save_stat: "int", on_save: "none", dc_stat: ["int", "wis", "cha"], range: 60, control: { condition: "stunned", expires: "target-next-end" },
      ...(boss.kit.leader ? { activation_type: "action" } : { legendary_type: "action", legendary_cost: 1 }) }, creatureData);
    const activity = Object.values(item.system.activities ?? {})[0];
    if (activity) activity.target.affects.count = String(targets);
    return item;
  };
  const shiftItems = shift && shiftData.key === "mindFracture"
    ? { one: await fractureItem(1), ...(shiftData.stages.includes("quarter") ? { two: await fractureItem(2) } : {}) } : null;
  const bossFlag = shift || lastStand ? { boss: { level: boss.level, ...(shift ? { shift: shiftData } : {}), ...(shiftItems ? { shiftItems } : {}),
    ...(lastStand ? { lastStand: { signature: signatureName } } : {}) } } : {};

  const needsImage = !img || !tokenImg;
  const themeImage = needsImage ? await getThemeImage(creatureType) : null;
  const finalPortrait = img || themeImage || "icons/svg/mystery-man.svg";
  const finalToken = tokenImg || themeImage || null;

  const actorData = {
    name,
    type: "npc",
    ...(legresCount > 0 || bossFlag.boss || creatureData.summonOf ? { flags: { "encounter-forge": { ...(legresCount > 0 ? { legendaryResistance: true } : {}), ...bossFlag,
      ...(creatureData.summonOf ? { summonOf: creatureData.summonOf } : {}) } } } : {}),
    img: finalPortrait,
    folder: folderId,
    prototypeToken: {
      disposition: disposition ?? CONST.TOKEN_DISPOSITIONS.HOSTILE,
      ...hostileNameDisplay(disposition ?? CONST.TOKEN_DISPOSITIONS.HOSTILE),
      ...(finalToken ? { texture: { src: finalToken } } : {})
    },
    system: {
      ...(spellDrift ? { bonuses: { spell: { dc: String(spellDrift) } } } : {}),
      abilities: {
        str: { value: stats.str },
        dex: { value: stats.dex },
        con: { value: stats.con },
        int: { value: stats.int },
        wis: { value: stats.wis },
        cha: { value: stats.cha }
      },
      attributes: {
        hp: { value: stats.hp, max: stats.hp, formula: "" },
        spellcasting: spellInfo?.castingStat ?? "",
        // flat AC and dnd5e 6 overrides omit cover and bonuses
        ac: npcHasField("attributes.ac.calcs") ? { flat: stats.ac, calcs: ["natural"] } : { flat: stats.ac, calc: "natural" },
        movement: {
          ...npcSpeeds(stats.speeds),
          hover: false,
          units: "ft"
        },
        senses: dnd5eAtLeast(5, 3)
          ? {
              ranges: {
                darkvision: senses?.darkvision || null,
                blindsight: senses?.blindsight || null,
                tremorsense: senses?.tremorsense || null,
                truesight: senses?.truesight || null
              },
              units: "ft",
              special: ""
            }
          : {
              darkvision: senses?.darkvision ?? 0,
              blindsight: senses?.blindsight ?? 0,
              tremorsense: senses?.tremorsense ?? 0,
              truesight: senses?.truesight ?? 0,
              units: "ft",
              special: ""
            }
      },
      skills: Object.fromEntries(
        ALL_SKILLS.map(s => {
          // expertise doubles proficiency so flat bonuses undercount it
          const value = skills?.[s] ?? 0, fix = drift ? Math.floor(stats.prof * value) - Math.floor(getProfBonus(cr) * value) : 0;
          return [s, { value, ability: skillAbility(s), ...(fix ? { bonuses: { check: String(fix), passive: "" } } : {}) }];
        })
      ),
      details: {
        cr: crNum,
        xp: { value: xp },
        type: { value: creatureType, subtype: "", swarm: creatureData.mob ? stats.size || "med" : "", custom: "" }
      },
      resources: (hasLegActions || legresCount > 0 || hasLairActions) ? {
        legact: { value: hasLegActions ? legactCount : 0, max: hasLegActions ? legactCount : 0 },
        legres: { value: legresCount, max: legresCount },
        ...(hasLairActions ? { lair: { value: true, initiative: 20 } } : {})
      } : {},
      traits: {
        size: stats.size || "med",
        dr: { value: resistances, bypasses: [] },
        di: { value: immunities, bypasses: [] },
        dv: { value: [], bypasses: [] },
        ci: { value: conditionImmunities }
      }
    }
  };

  const actor = await Actor.create(actorData, { chatMessage: false });
  if (!actor) return null;

  const mainActions = actions.filter(action => !action.activation_type || action.activation_type === "action");
  const multiattackItem = (mainActions.length > 1 || creatureData.boss?.attacks > 1) ? {
    name: game.i18n.localize("ENCOUNTERFORGE.Generated.MultiattackName"),
    type: "feat",
    img: await pickIconFromFolders(["icons/weapons/swords", "icons/weapons"], "icons/svg/combat.svg"),
    system: {
      description: { value: `<p>${creatureData.boss ? bossMultiattackText(creatureData) : multiattackText(mainActions, closeAction)}</p>` },
      type: { value: "monster", subtype: "" },
      activities: buildUtilityActivity()
    }
  } : null;

  const [actionItems, traitItems] = await Promise.all([
    Promise.all((closeAction ? [...actions, closeAction] : actions).map(a => a._fullClone
      ? buildActionItemFromClone(a, creatureData)
      : buildActionItem(a, creatureData))),
    Promise.all(traits.map(t => t._fullClone
      ? buildFeatureItemFromClone(t, creatureData)
      : buildFeatureItem(t, creatureData)))
  ]);

  const signatureAt = boss ? actions.findIndex(action => action.id === boss.signatureId) : -1;
  if (signatureAt >= 0) actionItems[signatureAt].flags = { ...actionItems[signatureAt].flags, "encounter-forge": { bossRole: "signature" } };

  let legendaryIntroItem = null;
  if (hasLegActions) {
    const legActionTraits = traits.filter(t => t.legendary_type === "action");
    const optionLines = legActionTraits.map(t => {
      if (t.boss_option) return `<li><strong>${t.name}.</strong> ${t.legendary_summary}${t.legendary_once ? " " + game.i18n.localize("ENCOUNTERFORGE.Generated.LegendaryOnceARound") : ""}</li>`;
      const dc = saveDC(profBonus, stats, dcStatOf(t));
      const cost = t.legendary_cost ?? 1;
      const costStr = cost > 1
        ? game.i18n.format("ENCOUNTERFORGE.Generated.LegendaryActionCost", { cost })
        : game.i18n.localize("ENCOUNTERFORGE.Generated.LegendaryActionCostSingle");
      const summary = formatDesc(t.description, dc, profBonus, (t._resolvedDamage || t.damage_fallback)?.[0])
        .replace(/<[^>]+>/g, "").trim().slice(0, 120);
      const ellipsis = summary.length === 120 ? "..." : "";
      return `<li><strong>${t.name}</strong> (${costStr}). ${summary}${ellipsis}</li>`;
    }).join("");

    const optionBlock = optionLines
      ? `<ul>${optionLines}</ul>`
      : "";

    legendaryIntroItem = {
      name: game.i18n.localize("ENCOUNTERFORGE.Generated.LegendaryActionsName"),
      type: "feat",
      img: await pickIconFromFolders(CATEGORY_FOLDERS.legendary, "icons/svg/mystery-man.svg"),
      system: {
        description: {
          value: `<p>${creatureData.boss ? game.i18n.format("ENCOUNTERFORGE.Generated.LegendaryActionsIntroBoss", { uses: legactCount }) : game.i18n.localize("ENCOUNTERFORGE.Generated.LegendaryActionsIntro")}</p>${optionBlock}`
        },
        type: { value: "monster", subtype: "" }
      }
    };
  }

  const minionItem = creatureData.minion ? {
    name: game.i18n.localize(creatureData.mob ? "ENCOUNTERFORGE.Generated.MobName" : "ENCOUNTERFORGE.Generated.MinionName"),
    type: "feat",
    img: await pickIconFromFolders(CATEGORY_FOLDERS.passive, "icons/svg/mystery-man.svg"),
    system: {
      description: { value: creatureData.mob
        ? `<p>${game.i18n.format("ENCOUNTERFORGE.Generated.MobDesc", { count: creatureData.mob, name: creatureData.minionName ?? name })}</p><p>${game.i18n.localize("ENCOUNTERFORGE.Generated.MobAttack")}</p><p>${game.i18n.format("ENCOUNTERFORGE.Generated.MobOverkill", { name: creatureData.minionName ?? name })}</p>`
        : `<p>${game.i18n.localize("ENCOUNTERFORGE.Generated.MinionDesc")}</p><p>${game.i18n.format("ENCOUNTERFORGE.Generated.MinionOverkill", { name: creatureData.minionName ?? name })}</p>` },
      type: { value: "monster", subtype: "" }
    }
  } : null;

  const shiftItem = shift ? {
    name: shift.name,
    type: "feat",
    img: shift.icon,
    system: { description: { value: shift.description }, type: { value: "monster", subtype: "" } },
    flags: { "encounter-forge": { bossShift: creatureData.boss.shift.key } }
  } : null;
  const lastStandItem = lastStand ? {
    name: lastStand.name,
    type: "feat",
    img: lastStand.icon,
    system: { description: { value: lastStand.description }, type: { value: "monster", subtype: "" } },
    flags: { "encounter-forge": { bossLastStand: true } }
  } : null;

  const items = [
    ...(multiattackItem ? [multiattackItem] : []),
    ...actionItems,
    ...traitItems,
    ...(shiftItem ? [shiftItem] : []),
    ...(lastStandItem ? [lastStandItem] : []),
    ...(legendaryIntroItem ? [legendaryIntroItem] : []),
    ...(minionItem ? [minionItem] : [])
  ];

  if (spellInfo) {
    const allSpells = [...spellInfo.cantrips, ...spellInfo.leveled];

    const resolvedItems = await Promise.all(
      allSpells.map(async spell => {
        const result = await importSpellItem(spell);
        if (result.source === "compendium") return buildSpellItemFromClone(spell);
        return buildSyntheticSpellItem(spell, creatureData);
      })
    );

    const spellcastingIcon = await pickIconFromFolders(
      ["icons/magic/symbols", "icons/magic/holy"],
      "icons/svg/mystery-man.svg"
    );
    const spellcastingFeature = {
      name: game.i18n.localize("ENCOUNTERFORGE.Generated.SpellcastingName"),
      type: "feat",
      img: spellcastingIcon,
      system: {
        description: { value: buildSpellcastingDesc(spellInfo, name) },
        type: { value: "monster", subtype: "" }
      }
    };

    items.push(spellcastingFeature, ...resolvedItems);
  }

  if (items.length) await actor.createEmbeddedDocuments("Item", items, { chatMessage: false });

  Hooks.callAll("encounterForge.creatureCreated", { actor, creatureData });

  if (creatureData.openSheet !== false) {
    actor.sheet.render(true);
    ui.notifications.info(
      game.i18n.format("ENCOUNTERFORGE.Notify.Created", { name, cr: crToDisplay(cr) })
    );
  }

  return actor;
}

export { createActor };
