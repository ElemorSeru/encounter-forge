import { MIN_ENEMY_HP, MIN_ENEMY_DPR, HIT_CHANCE } from "./combat-estimator.js";

export const MINION_SHARE = 0.25;
export const MINION_HP = 1;

export function crowdBudget(fullRequest, crowdRequest, full, minions) {
  const share = full / (full + MINION_SHARE * minions);
  const perEnemyHP = Math.max(MIN_ENEMY_HP, fullRequest.requestedHP * share / full);
  const perEnemyDPR = Math.max(MIN_ENEMY_DPR, fullRequest.requestedDPR * share / full);
  return {
    full: { ...fullRequest, perEnemyHP, perEnemyDPR, groupHP: perEnemyHP * full, groupDPR: perEnemyDPR * full },
    minion: { damage: crowdRequest.requestedDPR * (1 - share) / minions / HIT_CHANCE }
  };
}

export function minionSheet(creature, { damage }) {
  const sheet = structuredClone(creature);
  const [action] = sheet.actions;
  sheet.stats.hp = MINION_HP;
  action._resolvedDamage = [String(Math.max(1, Math.round(damage))), action._resolvedDamage?.[1] ?? "bludgeoning"];
  action.add_modifier = false;
  if (damage < 1) action.hit_penalty = Math.min(10, Math.round(12 * (1 - damage)));
  else delete action.hit_penalty;
  sheet.minion = true;
  return sheet;
}

export const SUMMON_SHARE = 1 / 3;
export const summonSheet = (base, boss, count) => minionSheet(base, { damage: (boss.damageFit?.actual ?? 0) * SUMMON_SHARE / count / HIT_CHANCE });

export const KIN_COUNT = 2;
export const KIN_SHARE = 1 / 3;
export const callsKin = creature => !!creature.actions?.some(action => action.id === "summon_lesser");

const KIN_SIZES = ["tiny", "sm", "med", "lg", "huge", "grg"];
export function kinFor(caller, base) {
  const kin = structuredClone(base);
  if (KIN_SIZES.indexOf(kin.stats.size) > KIN_SIZES.indexOf(caller.stats.size)) kin.stats.size = caller.stats.size;
  return kin;
}

export function kinBudget({ hp, dpr }) {
  const each = KIN_SHARE / KIN_COUNT;
  return { hp: hp * (1 - KIN_SHARE), dpr: dpr * (1 - KIN_SHARE), kin: { hp: hp * each, dpr: dpr * each } };
}

export const minionDPR = sheet => Number(sheet.actions[0]._resolvedDamage[0]) * Math.max(0.05, HIT_CHANCE - 0.05 * (sheet.actions[0].hit_penalty ?? 0));
export const minionDPRAt = damage => minionDPR(minionSheet({ stats: {}, actions: [{}] }, { damage }));

export function mobSizes(members, groups) {
  const count = Math.min(members, Math.max(1, Math.round(Number(groups)) || 1));
  return Array.from({ length: count }, (_, i) => Math.floor(members / count) + (i < members % count ? 1 : 0));
}

export function mobSheet(minion, members) {
  if (!minion.minion || !/^\d+$/.test(minion.actions[0]._resolvedDamage[0])) throw new Error("A mob needs a minion with flat damage");
  const sheet = structuredClone(minion);
  sheet.stats.hp = members * MINION_HP;
  sheet.mob = members;
  return sheet;
}

export const mobDPR = sheet => minionDPR(sheet) * sheet.mob;

export const mobDamageFormula = perMember => MINION_HP === 1 ? `${perMember} * @attributes.hp.value` : `${perMember} * ceil(@attributes.hp.value / ${MINION_HP})`;

export const crowdCombat = creature => creature.mob ? { kind: "crowd", memberHP: MINION_HP } : { kind: "crowd" };
