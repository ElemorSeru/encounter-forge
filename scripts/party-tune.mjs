import { allocateHitPoints, allocateDamage } from "./encounter-budget.js";
import { calibrateCreature } from "./calibrator.js";
import { encounterNPCs } from "./encounter-access.mjs";
import { sampleCombats } from "./combat-trials.mjs";
import { prepareSelectedParty } from "./selected-party-fit.mjs";
import { minionSheet, mobSizes, mobSheet, crowdCombat, callsKin, kinBudget, kinFor, summonSheet, KIN_COUNT } from "./minions.js";
import { shiftValues, shiftBudget } from "./solo-boss.js";

export const DROP_TARGETS = {
  group: { easy: 0.03, medium: 0.1, hard: 0.4, deadly: 0.75 },
  single: { easy: 0.02, medium: 0.06, hard: 0.25, deadly: 0.5 }
};
export const WIPE_LIMIT = 0.03;
export const FOCUS_EVERY = 4;
export const TUNE_RANGE = { hp: [0.15, 3], dpr: [0.3, 3] };

export function dropTarget(players, difficulty) {
  const t = Math.min(1, (players - 1) / 3);
  return DROP_TARGETS.single[difficulty] * (1 - t) + DROP_TARGETS.group[difficulty] * t;
}

export const wipeLimit = players => players > 1 ? WIPE_LIMIT : 1;
export const BOSS_STEP = 1 / 3, BOSS_WIPE_LIMIT = 0.05;
export function bossDropTarget(players, difficulty) {
  const next = { easy: "medium", medium: "hard", hard: "deadly" }[difficulty], here = dropTarget(players, difficulty);
  return next ? here + (dropTarget(players, next) - here) * BOSS_STEP : here;
}
export const bossWipeLimit = (players, difficulty) => players > 1 && difficulty === "deadly" ? BOSS_WIPE_LIMIT : wipeLimit(players);

const clamp = (value, [low, high]) => Math.min(high, Math.max(low, value));
const logit = share => Math.log(share / (1 - share));

export const FIGHT_TACTICS = { targeting: { enemy: "random" }, alternate: { every: FOCUS_EVERY, targeting: { enemy: "weakest" } } };

export function summarizeFights(samples) {
  let rounds = 0, wins = 0, winRounds = 0, drops = 0, wipes = 0;
  for (const sample of samples) {
    const characters = sample.actors.filter(actor => actor.side === "party");
    rounds += sample.rounds;
    if (characters.some(actor => actor.knockouts > 0)) drops++;
    if (characters.some(actor => actor.hp > 0)) { wins++; winRounds += sample.rounds; } else wipes++;
  }
  const n = samples.length;
  return { length: wins >= n * 0.1 ? winRounds / wins : rounds / n, drops: drops / n, wipes: wipes / n, fights: n };
}

export async function scaledGroup(creatures, { hp, dpr, solo = false, kin = null, rounds }) {
  const group = creatures.map(creature => structuredClone(creature)), fight = rounds ? { rounds, enemies: group.length } : null;
  const hitPoints = allocateHitPoints(group, hp), damage = allocateDamage(group, dpr, null);
  for (const [i, creature] of group.entries()) {
    creature.solo = solo;
    const budget = shiftBudget(creature, { hp: hitPoints[i], dpr: damage[i].target }), own = kin && callsKin(creature) ? kinBudget(budget) : budget;
    await calibrateCreature(creature, fight ? { ...own, fight } : own, null);
    if (own.kin) {
      creature.kin = kinFor(creature, kin);
      await calibrateCreature(creature.kin, fight ? { ...own.kin, fight } : own.kin, null);
    }
  }
  return group;
}

export async function tuneEncounter(creatures, party, { hp, dpr, minimum = { hp: 0, dpr: 0 }, rounds, players = party.length, difficulty, solo = false,
  saveRounding = "per-type", seed, trials = 128, budget = 9, time = Infinity, bias = 1, minions = null, kin = null }, sample = sampleCombats) {
  const target = solo ? bossDropTarget(players, difficulty) : dropTarget(players, difficulty), deadline = performance.now() + time;
  const limit = solo ? bossWipeLimit(players, difficulty) : wipeLimit(players);
  const length = solo ? rounds + 1 : rounds;
  let scale = { hp: 1, dpr: 1 }, best = null, last = null, used = 0;
  const history = [];
  const over = () => last.drops > target || last.wipes > limit;
  const lengthOff = () => Math.abs(last.length - length) >= Math.max(0.25, length * 0.08);
  const dangerOff = () => Math.abs(last.drops - target) >= 0.04 || last.wipes > limit;
  const measure = async at => {
    const group = await scaledGroup(creatures, { hp: Math.max(minimum.hp, hp * at.hp), dpr: Math.max(minimum.dpr, dpr * at.dpr), solo, kin, rounds });
    const minion = minions && minionSheet(minions.creature, { damage: minions.damage * at.dpr });
    const called = group.flatMap(creature => creature.kin ? Array.from({ length: KIN_COUNT }, () => structuredClone(creature.kin)) : []);
    const full = [...group, ...called];
    const crowd = (!minions ? [] : minions.groups ? mobSizes(minions.count, minions.groups).map(size => mobSheet(minion, size))
      : Array.from({ length: minions.count }, () => structuredClone(minion)));
    const summoned = group.flatMap((creature, source) => {
      if (!creature.summonBase) return [];
      const { count } = shiftValues(creature.boss.shift, creature), sheet = summonSheet(creature.summonBase, creature, count);
      return creature.boss.shift.stages.flatMap((_, stage) => Array.from({ length: count }, () => ({ creature: structuredClone(sheet), source, stage: stage + 1 })));
    });
    const extra = [...crowd, ...summoned.map(row => row.creature)];
    const rows = encounterNPCs([...full, ...extra], party, { rounds: length, access: "separated", saveRounding });
    const enemies = rows.map((row, index) => {
      if (index < full.length) return row.combat;
      const summon = summoned[index - full.length - crowd.length];
      return { ...row.combat, minion: crowdCombat(extra[index - full.length]), ...(summon ? { joins: { source: rows[summon.source].combat.id, stage: summon.stage } } : {}) };
    });
    used++;
    return summarizeFights((await sample(party, enemies, { seed, trials, saveRounding, ...FIGHT_TACTICS })).samples);
  };
  const run = async () => {
    last = await measure(scale);
    history.push({ ...scale, ...last });
    const error = Math.abs(last.length - length) / length + Math.abs(last.drops - target) * (over() ? 3 : 2) + Math.max(0, last.wipes - limit) * 6;
    if (!best || error < best.error) best = { ...scale, error, measured: last };
    return used < budget && performance.now() < deadline;
  };
  const fitLength = async steps => {
    for (let i = 0; i < steps && lengthOff(); i++) {
      const next = clamp(scale.hp * clamp(length / last.length, [0.5, 1.8]), TUNE_RANGE.hp);
      if (next === scale.hp) break;
      scale = { ...scale, hp: next };
      if (!await run()) return false;
    }
    return true;
  };
  const fitDanger = async steps => {
    let low = null, high = null;
    for (let i = 0; i < steps && dangerOff(); i++) {
      const point = [Math.log(scale.dpr), logit((last.drops * trials + 0.5) / (trials + 1))];
      if (over()) high = point; else low = point;
      let next;
      if (low && high) {
        const t = high[1] > low[1] ? clamp((logit(target) - low[1]) / (high[1] - low[1]), [0.2, 0.8]) : 0.5;
        next = Math.exp(low[0] + (high[0] - low[0]) * t);
      } else {
        const move = (logit(target) - point[1]) / 4;
        next = scale.dpr * Math.exp(over() ? clamp(move, [-0.7, -0.14]) : clamp(move, [0.14, 0.7]));
      }
      next = clamp(next, TUNE_RANGE.dpr);
      if (Math.abs(Math.log(next / scale.dpr)) < 0.03) break;
      scale = { ...scale, dpr: next };
      if (!await run()) return false;
    }
    return true;
  };
  if (await run()) (await fitLength(2)) && (await fitDanger(4)) && (await fitLength(1)) && (await fitDanger(2));
  const { length: measuredLength, drops, wipes } = best.measured;
  const heldByWipes = wipes >= limit / 2;
  const missed = Math.abs(measuredLength - length) > 2 || drops - target > 0.25 || (target - drops > 0.25 && !heldByWipes) || (players > 1 && wipes > 0.1);
  if (bias === 1) return { hp: best.hp, dpr: best.dpr, measured: best.measured, target, steps: used, missed, history };
  const shifted = { hp: best.hp, dpr: best.dpr * bias };
  return { ...shifted, measured: await measure(shifted), fitted: best.measured, target, steps: used, missed, history };
}

export async function tuneSelectedParty(creatures, snapshots, { edition, ...options }, sample) {
  const group = await scaledGroup(creatures, options);
  const prepared = prepareSelectedParty(snapshots, group, { edition, saveRounding: options.saveRounding,
    context: { rounds: options.rounds, targets: snapshots.length } });
  const result = await tuneEncounter(creatures, prepared.party, { ...options, players: snapshots.length }, sample);
  return { ...result, unmodeled: prepared.characters.filter(row => row.unmodeled.length).map(row => row.name) };
}
