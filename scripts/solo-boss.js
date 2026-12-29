import { XP_DIFFICULTIES, crForXP, encounterXP } from "./cr-engine.js";

export const BOSS_DIFFICULTIES = XP_DIFFICULTIES;
const bossXP = (level, players, difficulty) => encounterXP(level, difficulty, 1 / 3) * players;

export const bossStatCR = level => crForXP(bossXP(level, 4, "medium"));

export const bossLabelCR = (level, players, difficulty) => crForXP(bossXP(level, players, difficulty));
const HIT_SIZE = { easy: 0.7, medium: 1, hard: 1.1, deadly: 1.2 };
const SIGNATURE_HITS = 1.5, SIGNATURE_PER_ATTACK = 0.6, AREA_HITS = 0.6, AREA_TARGETS = 2;
const MIN_HIT = 2.5;

export function bossKit(level, rounds) {
  const leader = level <= 4;
  return {
    level, leader,
    attacks: level >= 8 ? 3 : 2,
    swap: leader ? 0 : level >= 17 ? 2 : 1,
    legendaryUses: leader ? 0 : 3,
    options: leader ? [] : ["advance", "pounce", "control", ...(level >= 11 ? ["area"] : [])],
    resistance: leader ? 0 : Math.ceil(rounds / 2) + (level >= 17 ? 1 : 0),
    lastStand: level >= 11,
    repeatShift: level >= 17
  };
}

export const BOSS_SHIFTS = { undead: "deadRise", humanoid: "rally", beast: "frenzy", monstrosity: "molt", dragon: "wrath",
  fiend: "hellfire", aberration: "mindFracture", construct: "overdrive", elemental: "surge", fey: "mirrorSplit" };

export function bossShift(kit, creatureType) {
  return { key: BOSS_SHIFTS[creatureType] ?? "molt", stages: kit.repeatShift ? ["half", "quarter"] : ["half"], ...(kit.leader ? { leader: true } : {}) };
}

export const SUMMONS = ["deadRise", "rally"];
export const HAZARDS = ["hellfire", "surge"];
const HAZARD_HITS = 0.6;
export const summonCount = (level, players) => Math.min(10, Math.max(2, Math.round((2 + Math.floor(level / 2.5)) * players / 4)));

const MOLT_SHARE = 0.2;

export function shiftValues(shift, creature) {
  if (shift?.key === "overdrive") return { ac: 2, ...(shift.leader ? { attacks: 1 } : { legendary: 1 }) };
  if (shift?.key === "frenzy") return { speed: 10, attacks: 1 };
  if (shift?.key === "mirrorSplit") return { doubles: 2 };
  if (shift?.key === "mindFracture") return shift.leader ? { leader: true } : {};
  if (SUMMONS.includes(shift?.key)) return { count: summonCount(creature?.boss?.level ?? 1, creature?.boss?.players ?? 4) };
  if (HAZARDS.includes(shift?.key)) {
    const signature = creature?.actions?.find(action => action.id === creature?.boss?.signatureId);
    return { damage: Math.max(1, Math.round(HAZARD_HITS * (creature?.boss?.plan?.hit ?? 0))),
      type: shift.key === "hellfire" ? "fire" : signature?._resolvedDamage?.[1] ?? "lightning" };
  }
  const signature = [...(creature?.actions ?? []), ...(creature?.closeAction ? [creature.closeAction] : [])].find(action => action.id === creature?.boss?.signatureId)?.name;
  const charged = signature ? { signature } : {};
  if (shift?.key === "molt") return { temp: Math.max(1, Math.round((creature?.stats?.hp ?? 0) * MOLT_SHARE)), ...charged };
  if (shift?.key === "wrath") {
    const walk = creature?.stats?.speeds?.walk ?? 30, fly = creature?.stats?.speeds?.fly ?? 0;
    return { ...charged, ...(2 * walk > fly ? { fly: 2 * walk } : {}) };
  }
  return {};
}

const SHIFT_FIT = {
  overdrive: { leader: { hp: 1.06, dpr: 0.9 }, boss: { hp: 1.07, dpr: 0.99 } },
  molt: { leader: { hp: 0.84, dpr: 1.02 }, boss: { hp: 0.79, dpr: 1.03 } },
  wrath: { leader: { hp: 1, dpr: 1.11 }, boss: { hp: 1, dpr: 1.02 } },
  frenzy: { leader: { hp: 0.98, dpr: 0.83 }, boss: { hp: 0.99, dpr: 0.92 } },
  mindFracture: { leader: { hp: 0.95, dpr: 1.2 }, boss: { hp: 0.97, dpr: 0.98 } },
  deadRise: { leader: { hp: 0.9, dpr: 0.98 }, boss: { hp: 0.91, dpr: 0.98 } },
  rally: { leader: { hp: 0.89, dpr: 0.96 }, boss: { hp: 0.92, dpr: 0.98 } },
  hellfire: { leader: { hp: 1, dpr: 0.91 }, boss: { hp: 1, dpr: 0.98 } },
  surge: { leader: { hp: 1, dpr: 0.89 }, boss: { hp: 1, dpr: 0.98 } },
  mirrorSplit: { leader: { hp: 0.84, dpr: 0.95 }, boss: { hp: 0.9, dpr: 1.01 } }
};
export function shiftBudget(creature, budget) {
  const fit = creature.boss?.shift && SHIFT_FIT[creature.boss.shift.key]?.[creature.boss.kit?.leader ? "leader" : "boss"];
  return fit ? { ...budget, hp: budget.hp * fit.hp, dpr: budget.dpr * fit.dpr } : budget;
}

const SHIFT_AT = { half: 0.5, quarter: 0.25 };
const PLAYED_SHIFTS = new Set(["overdrive", "molt", "wrath", "frenzy", "mindFracture", "mirrorSplit", ...SUMMONS, ...HAZARDS]);
export function playedShift(shift, creature) {
  if (!PLAYED_SHIFTS.has(shift?.key)) return null;
  const { ac, legendary, attacks, temp, signature, doubles } = shiftValues(shift, creature);
  return { kind: shift.key, at: shift.stages.map(stage => SHIFT_AT[stage]), ...(ac ? { ac } : {}), ...(legendary ? { legendary } : {}),
    ...(attacks ? { attacks } : {}), ...(temp ? { temp } : {}), ...(signature ? { recharge: true } : {}), ...(doubles ? { doubles } : {}) };
}

export const bossHitSize = (characterHP, difficulty) => Math.max(2.5, characterHP / 7) * HIT_SIZE[difficulty];

export const bossStretch = rounds => (rounds + 1) / rounds;

export function bossShape(kit, { rounds, signatureTargets, signatureSave = 0.75, hitChance, reactionHits = 0 }) {
  const length = rounds + 1, uses = Math.min(length, 1 + (length - 1) / 3);
  const signature = Math.max(SIGNATURE_HITS, SIGNATURE_PER_ATTACK * kit.attacks);
  const area = kit.options.includes("area") ? AREA_HITS : 0, pounce = kit.options.includes("pounce");
  const per = (attacks, hits, burst) => ((length - uses) * hitChance * attacks + uses * signatureSave * signatureTargets * signature) / length
    + hitChance * hits + signatureSave * AREA_TARGETS * area * burst + reactionHits;
  const configs = [];
  for (let attacks = kit.attacks; attacks >= 1; attacks--) for (const burst of area ? [1, 0] : [0]) for (const hits of pounce ? [1, 0] : [0]) {
    configs.push({ attacks, pounce: hits, burst, per: per(attacks, hits, burst) });
  }
  return { length, uses, signature, area, configs };
}

export function planBoss({ level, rounds, characterHP, budgets, spells = 0, signatureTargets, signatureSave, hitChance, reactionHits = 0 }) {
  const kit = bossKit(level, rounds);
  const shape = bossShape(kit, { rounds, signatureTargets, signatureSave, hitChance, reactionHits });
  const plans = {};
  for (const difficulty of BOSS_DIFFICULTIES) {
    if (!Number.isFinite(budgets[difficulty])) continue;
    const damage = Math.max(0, budgets[difficulty] - spells), size = bossHitSize(characterHP, difficulty);
    let pick = shape.configs.findIndex(config => damage / config.per >= size * 0.8);
    if (pick < 0) pick = shape.configs.length - 1;
    plans[difficulty] = { damage, pick };
  }
  const present = BOSS_DIFFICULTIES.filter(d => plans[d]);
  for (let i = present.length - 2; i >= 0; i--) {
    const plan = plans[present[i]], above = plans[present[i + 1]];
    const hitAt = (p, index) => p.damage / shape.configs[index].per;
    while (plan.pick > 0 && hitAt(plan, plan.pick) > hitAt(above, above.pick)) plan.pick--;
  }
  for (const difficulty of present) {
    const plan = plans[difficulty], config = shape.configs[plan.pick], hit = Math.max(MIN_HIT, plan.damage / config.per);
    Object.assign(plan, { attacks: config.attacks, pounce: config.pounce, burst: config.burst, hit,
      signature: shape.signature * hit, area: shape.area * hit * config.burst, signatureUses: shape.uses, length: shape.length });
  }
  return { kit, plans };
}
