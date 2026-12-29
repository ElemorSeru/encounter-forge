import { simulate, validateCombatants } from "./combat.mjs";
import { random, combatRandom } from "./probability.mjs";

export const COMBAT_TRIAL_PROTOCOL = "xoshiro128ss-trials-1";

export function sampleCombats(party, enemies, { seed = 1, trials = 256, maxRounds = 20, targeting = {}, alternate = null, saveRounding = "native-total", recordActions = false } = {}, progress) {
  if (!Array.isArray(party) || !Array.isArray(enemies) || !party.length || !enemies.length || party.length > 10 || enemies.length > 60
    || party.some(actor => actor.side !== "party") || enemies.some(actor => actor.side !== "enemy")
    || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff || !Number.isInteger(trials) || trials < 1 || trials > 4096
    || typeof recordActions !== "boolean" || !Number.isInteger(maxRounds) || maxRounds < 1 || maxRounds > 20
    || (alternate !== null && (!Number.isInteger(alternate?.every) || alternate.every < 2 || alternate.every > 64 || !alternate.targeting))) throw new Error("Invalid combat trial request");
  validateCombatants([...party, ...enemies]);
  const rng = random(seed), samples = [], assumptions = new Set();
  const nextSeed = () => Math.floor(rng() * 0x100000000) || 1;
  for (let trial = 0; trial < trials; trial++) {
    const rollSeed = nextSeed(), seeds = new Map();
    for (const side of ["party", "enemy"]) for (const kind of ["hostile", "friendly"]) seeds.set(`combat-targeting:${side}:${kind}`, nextSeed());
    const offset = trial % party.length, ordered = [...party.slice(offset), ...party.slice(0, offset)];
    const roster = trial % 2 ? [...enemies, ...ordered] : [...ordered, ...enemies];
    const policy = alternate && trial % alternate.every === Math.floor(trial / alternate.every) % alternate.every ? alternate.targeting : targeting;
    const result = simulate(roster, { seed: rollSeed, maxRounds, targeting: policy, saveRounding, recordActions, rollRandom: combatRandom(rollSeed) }, label => {
      if (!seeds.has(label)) throw new Error("Unknown combat targeting stream");
      return seeds.get(label);
    });
    for (const text of result.assumptions) assumptions.add(text);
    const { status, winner, mutualDefeat, rounds, actors, metrics } = result;
    samples.push({ trial, seed: rollSeed, status, winner, mutualDefeat, rounds, actors, metrics, ...(recordActions ? { actionUses: result.actionUses } : {}) });
    if (progress && ((trial + 1) % 64 === 0 || trial + 1 === trials)) progress(trial + 1, trials);
  }
  return { seedProtocol: COMBAT_TRIAL_PROTOCOL, seed, trials, maxRounds, targeting: { ...targeting }, ...(alternate ? { alternate: { every: alternate.every, targeting: { ...alternate.targeting } } } : {}), saveRounding, ...(recordActions ? { recordActions: true } : {}),
    assumptions: [...assumptions], samples };
}
