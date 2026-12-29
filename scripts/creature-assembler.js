import { getCRTier, crToNumber, getProfBonus, crToDisplay } from "./cr-engine.js";
import { loadTraitPool, loadLegendaryTraits, selectTraits } from "./trait-selector.js";
import { loadJson, loadBaseActions } from "./utils.js";
import { selectSpells } from "./spell-engine.js";
import { getEnabledCustomEntries, registerCacheInvalidator } from "./custom-content.js";
import { actionTotalFor, estimateLegendaryDPR, HIT_CHANCE, damageShare, fixedDamage, loadCRBaseline } from "./combat-estimator.js";
import { stopsTurns } from "./encounter-kit.js";
import { bossKit, bossShift } from "./solo-boss.js";
import { HIT_BACK } from "./reaction-routines.mjs";

let _chassis = null;
let _actions = null;
let _actionsComplete = false;
let _descriptors = null;
let _boss = null;

registerCacheInvalidator(() => {
  _actions = null;
});

function withoutScaleValues(action) {
  const [formula, type] = action.damage_fallback ?? [];
  if (!/@scale\./.test(formula ?? "")) return action;
  return { ...action, damage_fallback: [formula.replace(/(\d*)@scale\.[\w.-]+/g, (_match, count) => `${count || 1}d6`), type] };
}

async function loadStaticData() {
  if (!_chassis) {
    _chassis = await loadJson("chassis/archetypes.json");
  }

  if (!_actions || !_actionsComplete) {
    const { actions, complete } = await loadBaseActions();
    _actions = [...actions, ...getEnabledCustomEntries("actions").map(withoutScaleValues)];
    _actionsComplete = complete;
  }

  if (!_descriptors) {
    const [names, types] = await Promise.all([
      loadJson("descriptors/names.json"),
      loadJson("descriptors/types.json")
    ]);
    _descriptors = { names, types };
  }

  if (!_boss) _boss = await loadJson("descriptors/boss.json");
}

function pickChassis(theme, avoid = []) {
  const filtered = theme === "any"
    ? _chassis
    : _chassis.filter(c => !c.themes || c.themes.includes(theme) || c.themes.includes("any"));
  const themed = filtered.length ? filtered : _chassis;
  const fresh = themed.filter(c => !avoid.includes(c.type));
  const pool = fresh.length ? fresh : themed;
  return pool[Math.floor(Math.random() * pool.length)];
}

function getChassisStats(chassis, cr) {
  const tier = getCRTier(cr);
  const key = `tier${tier}`;
  return chassis.tiers[key] || chassis.tiers[Object.keys(chassis.tiers)[0]];
}

function fisherYates(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const ATTACK_TYPES = new Set(["mwak", "rwak", "rsak"]);

function computeDiceFromTarget(action, targetPerActionDPR, stats, context = null) {
  const fallback = action.damage_fallback;
  if (!fallback) return null;
  const match = String(fallback[0]).match(/^(\d+)d(\d+)/i);
  if (!match) return fallback;
  const sides = Number(match[2]);
  const dieAvg = (sides + 1) / 2;
  const share = damageShare(action, context);
  if (share <= 0) return fallback;
  const perUse = targetPerActionDPR / share - fixedDamage(action, stats);
  const diceCount = Math.max(1, Math.round(perUse / dieAvg));
  return [`${diceCount}d${sides}`, fallback[1]];
}

const inCRRange = (action, crNum) => (action.cr_min === undefined || crNum >= action.cr_min) && (action.cr_max === undefined || crNum <= action.cr_max);

function pickBossActions({ meleePool, rangedPool, specialPool, crNum, excludeIds, boss, tier, perActionTargetDPR, stats, context }) {
  const loose = fisherYates(_actions.filter(a => !a.push && !excludeIds.has(a.id) && inCRRange(a, crNum)));
  const controls = a => a.action_type === "save" && !a.recharge && (stopsTurns(a) || !!a.effect?.condition);
  const modOf = a => {
    const key = a.attack_ability === "spellcasting" ? stats?.spellcasting : a.attack_ability ?? (a.uses_dex || ["rwak", "rsak"].includes(a.action_type) ? "dex" : "str");
    return Math.floor(((Number(stats?.[key]) || 10) - 10) / 2);
  };
  const [primary = null, other = null] = [meleePool[0] ?? loose.find(a => a.action_type === "mwak"), rangedPool[0]].filter(Boolean).sort((a, b) => modOf(b) - modOf(a));
  const second = other && modOf(other) >= modOf(primary) - 2 ? other : null;
  const control = boss.swap ? specialPool.find(controls) ?? loose.find(controls) ?? null : null;
  const area = a => a !== control && a.action_type === "save" && !!a.damage_fallback && !!a.aoe_targets;
  const signature = specialPool.find(a => area(a) && a.recharge) ?? specialPool.find(area)
    ?? loose.find(a => area(a) && a.recharge) ?? loose.find(area) ?? null;
  const picks = [primary, second, control, signature].map(a => a ? { ...a } : null);
  if (picks[3]) picks[3].recharge = "5-6";
  const actions = picks.filter(Boolean);
  for (const action of actions) {
    action._resolvedDamage = perActionTargetDPR !== undefined
      ? computeDiceFromTarget(action, perActionTargetDPR, stats, context) || action.damage_fallback || null
      : action.damage_tiers?.[`tier${tier}`] || action.damage_fallback || null;
  }
  const [primaryId, secondId, controlId, signatureId] = picks.map(a => a?.id ?? null);
  return { actions, close: null, roles: { primaryId, secondId, controlId, signatureId } };
}

const fillText = (text, values) => String(text ?? "").replace(/\{(\w+)\}/g, (all, key) => values[key] ?? all);

function ownLegendary(cr, theme, context) {
  const own = getEnabledCustomEntries("traits").filter(trait => trait.category === "legendary" && trait.legendary_type !== "resistance");
  const [actions, others] = [own.filter(trait => trait.legendary_type === "action"), own.filter(trait => trait.legendary_type !== "action")];
  return [actions, others].flatMap(pool => selectTraits(pool, cr, theme, 1, 0, context));
}

async function bossTraits(boss, picked, theme) {
  const { kit } = boss, text = _boss, traits = [];
  const byId = id => picked.actions.find(action => action.id === id);
  const primary = byId(picked.roles.primaryId), control = byId(picked.roles.controlId), signature = byId(picked.roles.signatureId);
  if (control && !control.control) {
    const { condition, expires = "target-next-end", save_stat: riderSave } = control.effect;
    const save = control.save_stat ?? riderSave ?? "wis";
    control._resolvedDamage = ["0", control._resolvedDamage?.[1] ?? control.damage_fallback?.[1] ?? "psychic"];
    control.description = fillText(text.control, { save: text.abilities[save] ?? save, condition: text.conditions[condition] ?? condition,
      expiry: text.expiry[expires] ?? text.expiry["target-next-end"] });
  }
  const option = (key, name, description, summary, extra = {}) => ({ ...extra, id: `boss_${key}`, name, type: "feature", category: "legendary", tags: ["any"],
    legendary_type: "action", legendary_cost: 1, boss_option: key, description, legendary_summary: summary });
  if (kit.options.includes("advance")) traits.push(option("advance", text.advance.name, text.advance.description, text.advance.summary));
  if (kit.options.includes("pounce") && primary) {
    const { effect, control: rider, recharge, _fullClone, ...attack } = primary;
    const values = { attack: primary.name };
    traits.push(option("pounce", text.pounce.name, fillText(text.pounce.description, values), fillText(text.pounce.summary, values), { ...attack, legendary_once: true }));
  }
  if (kit.options.includes("control") && control) {
    const condition = control.control?.conditions?.[0] ?? control.effect?.condition;
    const values = { control: control.name };
    traits.push(option("control", text.control_option.names[condition] ?? text.control_option.names.other,
      fillText(text.control_option.description, values), fillText(text.control_option.summary, values), { legendary_once: true }));
  }
  if (kit.options.includes("area")) {
    const look = text.area_option.themes[theme] ?? text.area_option.themes.any;
    const type = signature?._resolvedDamage?.[1] ?? look.type, values = { flavor: look.flavor, type };
    traits.push(option("area", look.name, fillText(text.area_option.description, values), fillText(text.area_option.summary, values), {
      legendary_once: true, action_type: "save", save_stat: "dex", on_save: "half", aoe_targets: 2, area: { type: "radius", size: 10 }, range_units: "self",
      dc_stat: signature?.dc_stat ?? ["str", "con"],
      damage_fallback: ["2d6", type], _resolvedDamage: ["2d6", type],
      push_description: fillText(text.area_option.push, values), push_summary: fillText(text.area_option.push_summary, values) }));
  }
  if (kit.resistance) {
    const base = (await loadLegendaryTraits()).find(trait => trait.legendary_type === "resistance");
    const values = { uses: kit.resistance };
    traits.push({ ...base, id: "boss_resistance", name: fillText(text.resistance_name, values), description: fillText(text.resistance, values), resistance_uses: kit.resistance });
  }
  return traits;
}

function pickActions(cr, theme, chassisType, count, excludeIds = new Set(), perActionTargetDPR = undefined, stats = null, context = null, caster = false, allowControl = true, boss = null, specials = true) {
  const crNum = crToNumber(cr);
  const tier = getCRTier(cr);

  const fits = a => {
    if (excludeIds.has(a.id)) return false;
    if (a.cr_min !== undefined && crNum < a.cr_min) return false;
    if (a.cr_max !== undefined && crNum > a.cr_max) return false;
    if (a.chassis_affinity && !a.chassis_affinity.includes(chassisType) && !a.chassis_affinity.includes("any")) return false;
    if (theme !== "any" && a.tags?.length > 0 && !a.tags.includes(theme) && !a.tags.includes("any")) return false;
    return true;
  };
  const filtered = _actions.filter(a => !a.push && fits(a));

  // themed entries sort before generic "any" fallbacks
  function themedFirst(pool) {
    const themed = fisherYates(pool.filter(a => theme !== "any" && a.tags?.includes(theme)));
    const generic = fisherYates(pool.filter(a => !(theme !== "any" && a.tags?.includes(theme))));
    const result = [];
    let t = [...themed], g = [...generic];
    while (t.length || g.length) {
      if (t.length && (!g.length || Math.random() < 0.75)) result.push(t.shift());
      else result.push(g.shift());
    }
    return result;
  }

  const MELEE_TYPES = new Set(["mwak"]);
  const isArtillery = chassisType === "artillery";
  const meleePool = themedFirst(filtered.filter(a => MELEE_TYPES.has(a.action_type)));
  const rangedPool = themedFirst(filtered.filter(a => ATTACK_TYPES.has(a.action_type) && !MELEE_TYPES.has(a.action_type)));
  const specialPool = themedFirst(filtered.filter(a => !ATTACK_TYPES.has(a.action_type) && (allowControl || !stopsTurns(a))));
  const pushPool = themedFirst(_actions.filter(a => a.push && (a.action_type === "msak") === caster && fits(a)));

  // Artillery leads with ranged; all other chassis guarantee a melee attack first.
  const primaryPool = isArtillery ? rangedPool : meleePool;
  const secondaryPool = isArtillery ? meleePool : rangedPool;

  if (boss) return pickBossActions({ meleePool, rangedPool, specialPool, crNum, excludeIds, boss, tier, perActionTargetDPR, stats, context });

  const actions = [];
  let firstPick = primaryPool.shift() ?? secondaryPool.shift();

  if (!firstPick) {
    const looseMelee = fisherYates(_actions.filter(a =>
      !a.push &&
      !excludeIds.has(a.id) &&
      (a.cr_min === undefined || crNum >= a.cr_min) &&
      (a.cr_max === undefined || crNum <= a.cr_max) &&
      MELEE_TYPES.has(a.action_type)
    ));
    const looseRanged = fisherYates(_actions.filter(a =>
      !excludeIds.has(a.id) &&
      (a.cr_min === undefined || crNum >= a.cr_min) &&
      (a.cr_max === undefined || crNum <= a.cr_max) &&
      ATTACK_TYPES.has(a.action_type) && !MELEE_TYPES.has(a.action_type)
    ));
    const [lp, ls] = isArtillery ? [looseRanged, looseMelee] : [looseMelee, looseRanged];
    firstPick = lp.shift() ?? ls.shift();
  }

  if (caster && !isArtillery && firstPick?.action_type === "mwak" && pushPool.length && Math.random() < 0.5) firstPick = pushPool[0];

  if (firstPick) actions.push(firstPick);
  const specialSlots = specials ? Math.min(count - 1, specialPool.length) : 0;
  actions.push(...specialPool.slice(0, specialSlots));
  const remaining = count - actions.length;
  if (remaining > 0) actions.push(...primaryPool.slice(0, remaining));
  if (actions.length < count) actions.push(...secondaryPool.slice(0, count - actions.length));

  let close = null;
  if (isArtillery && firstPick && !actions.some(a => MELEE_TYPES.has(a.action_type))) {
    const melee = meleePool[0];
    close = (Math.random() < 0.5 ? pushPool[0] : melee) ?? pushPool[0] ?? melee ?? null;
  }

  for (let i = 0; i < actions.length; i++) actions[i] = { ...actions[i] };
  if (close) close = { ...close, uses_dex: true };
  for (const action of close ? [...actions, close] : actions) {
    if (action.push && caster) action.attack_ability = stats.spellcasting;
    if (perActionTargetDPR !== undefined) {
      action._resolvedDamage = computeDiceFromTarget(action, perActionTargetDPR, stats, context) || action.damage_fallback || null;
    } else {
      const tierKey = `tier${tier}`;
      action._resolvedDamage = action.damage_tiers?.[tierKey] || action.damage_fallback || null;
    }
  }

  return { actions, close };
}

// Primary skills guaranteed; secondary skills 50% chance. Expertise at tier 4+
const THEME_SKILL_PROFILE = {
  beast: { primary: ["prc", "sur"], secondary: ["ste"] },
  undead: { primary: ["prc", "ste"], secondary: [] },
  aberration: { primary: ["prc"], secondary: ["ste", "arc"] },
  humanoid: { primary: ["prc"], secondary: ["ath", "ste", "itm", "per", "ins"] },
  elemental: { primary: ["ath"], secondary: ["prc"] },
  fey: { primary: ["prc", "ste"], secondary: ["dec", "per"] },
  fiend: { primary: ["dec", "prc"], secondary: ["itm", "ins"] },
  dragon: { primary: ["prc", "ste"], secondary: ["his"] },
  construct: { primary: ["ath", "prc"], secondary: [] },
  monstrosity: { primary: ["prc", "sur"], secondary: ["ath", "ste"] },
  any: { primary: ["prc"], secondary: [] }
};

const CHASSIS_SKILL_BONUS = {
  brute: ["ath"],
  lurker: ["ste", "prc"],
  skirmisher: ["acr", "ath"],
  controller: ["arc", "ins"],
  artillery: ["arc", "inv"],
  leader: ["per", "ins", "itm"]
};

const THEME_SENSES = {
  beast: { darkvision: 0, blindsight: 0, tremorsense: 0, truesight: 0 },
  undead: { darkvision: 60, blindsight: 0, tremorsense: 0, truesight: 0 },
  aberration: { darkvision: 60, blindsight: 30, tremorsense: 0, truesight: 0 },
  humanoid: { darkvision: 0, blindsight: 0, tremorsense: 0, truesight: 0 },
  elemental: { darkvision: 60, blindsight: 0, tremorsense: 30, truesight: 0 },
  fey: { darkvision: 60, blindsight: 0, tremorsense: 0, truesight: 0 },
  fiend: { darkvision: 120, blindsight: 0, tremorsense: 0, truesight: 0 },
  dragon: { darkvision: 120, blindsight: 30, tremorsense: 0, truesight: 0 },
  construct: { darkvision: 60, blindsight: 60, tremorsense: 0, truesight: 0 },
  monstrosity: { darkvision: 60, blindsight: 0, tremorsense: 0, truesight: 0 },
  any: { darkvision: 30, blindsight: 0, tremorsense: 0, truesight: 0 }
};

const THEME_SPEED_EXTRAS = {
  beast: [{ type: "swim", chance: 0.30, base: 30 }],
  undead: [{ type: "fly", chance: 0.20, base: 30 }],
  aberration: [{ type: "swim", chance: 0.30, base: 30 },
    { type: "climb", chance: 0.30, base: 20 }],
  humanoid: [],
  elemental: [{ type: "swim", chance: 0.25, base: 40 },
    { type: "fly", chance: 0.25, base: 40 }],
  fey: [{ type: "fly", chance: 0.40, base: 40 }],
  fiend: [{ type: "fly", chance: 0.40, base: 40 }],
  dragon: [{ type: "fly", chance: 0.85, base: 60 },
    { type: "swim", chance: 0.30, base: 30 }],
  construct: [],
  monstrosity: [{ type: "swim", chance: 0.20, base: 30 },
    { type: "climb", chance: 0.20, base: 20 }],
  any: []
};

function generateExtras(theme, chassisType, tier) {
  const rng = () => Math.random();

  const profile = THEME_SKILL_PROFILE[theme] || THEME_SKILL_PROFILE.any;
  const chassisBonus = CHASSIS_SKILL_BONUS[chassisType] || [];
  const skills = {};
  const canExpert = tier >= 4;

  for (const s of profile.primary) {
    skills[s] = canExpert ? 2 : 1;
  }
  for (const s of profile.secondary) {
    if (rng() < 0.5) skills[s] = 1;
  }
  for (const s of chassisBonus) {
    if (!skills[s]) skills[s] = 1;
  }

  const senses = { ...(THEME_SENSES[theme] || THEME_SENSES.any) };
  if (tier >= 3) {
    if (senses.darkvision > 0 && senses.darkvision < 120)
      senses.darkvision = Math.min(senses.darkvision + 30, 120);
    if (senses.blindsight > 0)
      senses.blindsight = Math.min(senses.blindsight + 15, 60);
    if (senses.tremorsense > 0)
      senses.tremorsense = Math.min(senses.tremorsense + 15, 60);
  }
  if (tier >= 5 && ["fiend", "dragon", "aberration"].includes(theme)) {
    senses.truesight = 10;
  }

  const speedExtras = {};
  for (const extra of (THEME_SPEED_EXTRAS[theme] || [])) {
    if (rng() < extra.chance) {
      speedExtras[extra.type] = extra.base + Math.floor((tier - 1) / 2) * 10;
    }
  }

  return { skills, senses, speedExtras };
}

const SIZE_ORDER = ["tiny", "sm", "med", "lg", "huge", "grg"];

const CHASSIS_SIZE_BY_TIER = {
  brute: ["med", "lg", "lg", "huge", "huge", "huge"],
  lurker: ["med", "med", "med", "med", "lg", "lg"],
  skirmisher: ["med", "med", "lg", "lg", "lg", "lg"],
  controller: ["med", "med", "med", "med", "lg", "lg"],
  artillery: ["med", "med", "med", "med", "lg", "lg"],
  leader: ["med", "med", "med", "lg", "lg", "lg"]
};

const THEME_SIZE_CAP = {
  humanoid: "med",
  fey: "lg",
  undead: "lg",
  fiend: "lg",
  aberration: "huge",
  beast: "huge",
  dragon: "grg",
  elemental: "huge",
  construct: "huge",
  monstrosity: "huge",
  any: "huge"
};

const SMALL_CHANCE = {
  humanoid: 0.20,
  fey: 0.30,
  beast: 0.25
};

function resolveSize(theme, chassisType, tier) {
  if (tier === 1) {
    const chance = SMALL_CHANCE[theme] ?? 0;
    if (chance > 0 && Math.random() < chance) return "sm";
  }

  const tierSizes = CHASSIS_SIZE_BY_TIER[chassisType] || CHASSIS_SIZE_BY_TIER.controller;
  const baseSize = tierSizes[Math.min(tier - 1, 5)];

  const capIdx = SIZE_ORDER.indexOf(THEME_SIZE_CAP[theme] ?? "huge");
  const baseIdx = SIZE_ORDER.indexOf(baseSize);
  return SIZE_ORDER[Math.min(baseIdx, capIdx)];
}

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function generateName(theme) {
  const { names, types } = _descriptors;
  const typePool = (theme !== "any" && types[theme]) ? types[theme] : types["any"];
  const noun = pick(typePool);

  if (theme === "humanoid" && names.first_names?.length) {
    const first = pick(names.first_names);
    const base = `${first} ${noun}`;
    if (names.titles?.length && Math.random() < 0.30) {
      return `${pick(names.titles)} ${base}`;
    }
    return base;
  }

  const prefixPool = names.theme_prefixes?.[theme]?.length
    ? names.theme_prefixes[theme]
    : names.prefixes;
  return `${pick(prefixPool)} ${noun}`;
}

async function assembleCreature(cr, theme, forceName, isSolo = false, isSummon = false, targetDPR = undefined, context = null, kit = null) {
  await loadStaticData();

  const traitPool = await loadTraitPool();
  const tier = getCRTier(cr);
  const crNum = crToNumber(cr);
  const profBonus = getProfBonus(cr);

  const chassis = kit?.minion ? _chassis.find(c => c.type === "brute") : pickChassis(theme, kit?.avoidRoles);
  const dmgDC = (await loadCRBaseline())[crToDisplay(cr)]?.save_dc;
  const stats = { ...getChassisStats(chassis, cr), ...(dmgDC ? { maxDC: dmgDC + 2 } : {}) };

  const traitCount = kit?.minion ? 0 : Math.min(1 + Math.floor(tier / 2), 4);
  const maxCRAdjust = tier <= 2 ? 1 : tier <= 4 ? 2 : 3;

  const allowControl = kit?.control !== false;
  const boss = isSolo && kit?.boss ? { ...kit.boss, kit: bossKit(kit.boss.level, kit.boss.rounds) } : null;
  const takesTurns = trait => !!trait.control || (trait.activation_type === "action" && !!trait.save_stat);
  const needsAllies = trait => /\ball(y|ies)\b/i.test(trait.description ?? "");
  const allowed = traitPool.filter(trait => (allowControl || !takesTurns(trait)) && kit?.[trait.activation_type] !== "none" && !(boss && needsAllies(trait)));
  const taken = new Set();
  let traits = selectTraits(allowed, cr, theme, traitCount, maxCRAdjust, context).filter(trait =>
    !["reaction", "bonus"].includes(trait.activation_type) || (!taken.has(trait.activation_type) && !!taken.add(trait.activation_type)));
  for (const kind of ["bonus", "reaction"]) {
    if (kit?.[kind] !== true || traits.some(trait => trait.activation_type === kind)) continue;
    traits.push(...selectTraits(allowed.filter(trait => trait.activation_type === kind), cr, theme, 1, Infinity, context));
  }

  if ((tier >= 5 || isSolo) && !kit?.minion && !boss) {
    const legendaryPool = await loadLegendaryTraits();

    if (isSolo) {
      const actionPool = legendaryPool.filter(t => t.legendary_type === "action");
      const nonActionPool = legendaryPool.filter(t => t.legendary_type !== "action");
      const guaranteedActions = selectTraits(actionPool, cr, theme, 1, 0, context);
      const otherLegendary = selectTraits(nonActionPool, cr, theme, 1, 0, context);
      traits = [...traits, ...guaranteedActions, ...otherLegendary];
    } else {
      const lair = trait => trait.legendary_type !== "lair" ? trait
        : { ...trait, ...(trait.lair_targets ? { aoe_targets: trait.lair_targets === "all" ? kit?.players ?? 4 : Math.min(trait.lair_targets, kit?.players ?? 4) } : {}) };
      traits = [...traits, ...selectTraits(legendaryPool.filter(trait => (allowControl || !takesTurns(trait)) && trait.id !== "legendary_lair_summon"), cr, theme, 1, 0, context).map(lair)];
    }
  }

  const spellInfo = kit?.minion ? null : await selectSpells(
    theme, tier, chassis.type, profBonus,
    { int: stats.int, wis: stats.wis, cha: stats.cha }, context
  );
  if (spellInfo && stats.maxDC) spellInfo.spellDC = Math.min(spellInfo.spellDC, stats.maxDC);

  // Solo bosses and summoned companions dont have summon_lesser in their action pool.
  const excludeIds = (isSolo || isSummon) ? new Set(["summon_lesser"]) : new Set();
  const actionCount = kit?.minion ? 1 : Math.max(isSolo ? 3 : (tier <= 1 ? 1 : tier <= 3 ? 2 : 3), kit?.signature ? 2 : 0);

  let perActionTargetDPR = undefined;
  if (targetDPR !== undefined) {
    const spellDPR = !context && spellInfo ? (tier <= 1 ? 1 : tier <= 3 ? 2 : tier <= 5 ? 3 : 4) * 5 * HIT_CHANCE * 0.3 : 0;
    const tempCreature = { solo: isSolo, traits, stats: { ...stats, prof: profBonus, spellcasting: spellInfo?.castingStat ?? "" } };
    const targetActionTotal = context ? Math.max(0, targetDPR - spellDPR - estimateLegendaryDPR(tempCreature, 0, context))
      : actionTotalFor(tempCreature, Math.max(0, targetDPR - spellDPR), actionCount > 0 ? 1 / actionCount : 0);
    perActionTargetDPR = actionCount > 0 ? targetActionTotal / actionCount : 0;
  }

  const rolled = { ...stats, prof: profBonus, spellcasting: spellInfo?.castingStat ?? "" };
  const picked = pickActions(cr, theme, chassis.type, actionCount, excludeIds, perActionTargetDPR, rolled, context, !!spellInfo, allowControl, boss?.kit, kit?.special !== "none");
  const plain = ({ effect, recharge, _fullClone, ...action }) => _fullClone?.img ? { ...action, img: _fullClone.img } : action;
  const actions = kit?.minion ? picked.actions.slice(0, 1).map(plain) : picked.actions;
  const close = kit?.minion ? null : picked.close;
  if (boss) {
    traits = [...traits, ...await bossTraits(boss, picked, theme), ...(boss.kit.leader ? [] : ownLegendary(cr, theme, context))];
    const attacks = [picked.roles.primaryId, picked.roles.secondId].map(id => picked.actions.find(action => action.id === id)).filter(Boolean);
    const source = attacks.find(action => ["mwak", "msak"].includes(action.action_type)) ?? attacks[0], strike = { rwak: "mwak", rsak: "msak" }[source?.action_type];
    if (source) traits = traits.map(trait => HIT_BACK[trait.id] ? { ...trait, action_type: strike ?? source.action_type, attack_ability: source.attack_ability,
      uses_dex: source.uses_dex || !!strike, hit_penalty: source.hit_penalty, add_modifier: source.add_modifier, _resolvedDamage: source._resolvedDamage, boss_source: source.id } : trait);
  }
  else {
    const own = [...actions, close].filter(action => ["mwak", "rwak", "msak", "rsak"].includes(action?.action_type));
    const source = own.find(action => ["mwak", "msak"].includes(action.action_type)) ?? own[0], strike = { rwak: "mwak", rsak: "msak" }[source?.action_type];
    if (source) traits = traits.map(trait => HIT_BACK[trait.id] ? { ...trait, action_type: strike ?? source.action_type, attack_ability: source.attack_ability,
      uses_dex: source.uses_dex || !!strike } : trait);
  }
  if (stats.str < 10 && stats.dex > stats.str) {
    traits = traits.map(trait => trait.action_type === "mwak" && !trait._fullClone && !trait.attack_ability && !trait.boss_source ? { ...trait, uses_dex: true } : trait);
  }

  const name = (forceName && typeof forceName === "string" && forceName.trim()) ? forceName.trim() : generateName(theme);

  const extras = generateExtras(theme, chassis.type, tier);

  let finalAC = stats.ac;
  let finalHP = stats.hp;
  let speedBonus = 0;
  const resistances = [...(stats.resistances || [])];
  const immunities = [...(stats.immunities || [])];
  const conditionImmunities = [...(stats.condition_immunities || [])];
  const speeds = { ...stats.speeds };
  for (const [speedType, value] of Object.entries(extras.speedExtras)) {
    if (!speeds[speedType] || speeds[speedType] < value) speeds[speedType] = value;
  }

  for (const trait of traits) {
    const fx = trait.effect || {};
    if (fx.ac_bonus) finalAC += fx.ac_bonus;
    if (fx.hp_bonus) finalHP += fx.hp_bonus;
    if (fx.resistance) resistances.push(...fx.resistance);
    if (fx.immunity) immunities.push(...fx.immunity);
    if (fx.condition_immunity) conditionImmunities.push(...fx.condition_immunity);
    if (fx.speed) Object.assign(speeds, fx.speed);
    if (Number.isFinite(fx.speed_bonus)) speedBonus += fx.speed_bonus;
  }

  if (speedBonus) {
    for (const [mode, speed] of Object.entries(speeds)) {
      if (Number.isFinite(speed) && speed > 0) speeds[mode] = Math.max(0, speed + speedBonus);
    }
  }

  if (isSolo) {
    finalAC = finalAC + 2;
  }

  return {
    name,
    cr,
    theme,
    chassisType: chassis.type,
    profBonus,
    skills: extras.skills,
    senses: extras.senses,
    stats: {
      str: stats.str, dex: stats.dex, con: stats.con,
      int: stats.int, wis: stats.wis, cha: stats.cha,
      prof: profBonus,
      spellcasting: rolled.spellcasting,
      hp: finalHP,
      ac: finalAC,
      size: resolveSize(theme, chassis.type, tier),
      speeds,
      ...(stats.maxDC ? { maxDC: stats.maxDC } : {})
    },
    traits,
    actions,
    closeAction: close,
    resistances: [...new Set(resistances)],
    immunities: [...new Set(immunities)],
    conditionImmunities: [...new Set(conditionImmunities)],
    creatureType: theme === "any" ? "monstrosity" : theme,
    spellInfo,
    solo: isSolo,
    ...(boss ? { boss: { level: boss.level, rounds: boss.rounds, players: boss.players, characterHP: boss.characterHP, difficulty: boss.difficulty,
      ratios: boss.ratios, kit: boss.kit, attacks: boss.kit.attacks, primaryId: picked.roles.primaryId,
      attackIds: [picked.roles.primaryId, picked.roles.secondId].filter(Boolean), controlId: picked.roles.controlId, signatureId: picked.roles.signatureId,
      shift: bossShift(boss.kit, theme === "any" ? "monstrosity" : theme) } } : {}),
    ...(allowControl ? {} : { noControl: true }),
    ...(kit?.special === "none" ? { attacksOnly: true } : {})
  };
}

export { assembleCreature };
