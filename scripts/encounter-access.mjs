import { npcDirectRoutines, asControl } from "./npc-routines.mjs";
import { knockoutHealing } from "./healing-traits.mjs";
import { HAZARDS } from "./solo-boss.js";
import { validateSaveRounding } from "./damage-parts.mjs";
import { combatDefenses } from "./party-defenses.js";
import { spellPlacementTargets, validateAreaLayout } from "./spell-placement.mjs";
export { combatDefenses };

const MAX_COMBAT_ENEMIES = 60;

function encounterIDs(party, enemies, access) {
  if (!["separated", "clustered"].includes(access) || !Number.isInteger(enemies) || enemies < 1 || enemies > MAX_COMBAT_ENEMIES
    || !Array.isArray(party) || !party.length || party.length > 10) throw new Error("Declare encounter access and counts");
  const ids = Array.from({ length: enemies }, (_, index) => `npc-${index}`);
  if (new Set([...party.map(row => row.id), ...ids]).size !== party.length + enemies) throw new Error("Encounter IDs overlap");
  return ids;
}

export function encounterParty(party, enemies, access) {
  const ids = encounterIDs(party, enemies, access), result = structuredClone(party);
  for (const actor of result) if (actor.onEnemyKnockout) actor.onEnemyKnockout.nearby = access === "clustered" ? [...ids] : [];
  return result;
}

export function encounterNPCs(creatures, party, { rounds, access, maxRounds = 20, saveRounding = "per-type", spellTargets = {}, spellPlacements }) {
  validateSaveRounding(saveRounding);
  const profile = { saveProfileVersion: 1, saveRounding };
  const enemies = encounterIDs(party, creatures.length, access);
  if (!spellTargets || ![Object.prototype, null].includes(Object.getPrototypeOf(spellTargets))
    || Object.keys(spellTargets).some(id => !enemies.includes(id))) throw new Error("Unknown spell-area caster");
  if (!Number.isInteger(maxRounds) || maxRounds < 1 || maxRounds > 20
    || !Number.isInteger(rounds) || rounds < 1 || rounds > maxRounds) throw new Error("Invalid encounter duration");
  const ids = [...party.map(row => row.id), ...enemies];
  const targets = structuredClone(spellTargets), placed = {};
  if (spellPlacements !== undefined) {
    if (!spellPlacements || Object.getPrototypeOf(spellPlacements) !== Object.prototype
      || Object.keys(spellPlacements).some(key => !["layout", "casts"].includes(key))) throw new Error("Invalid encounter spell placements");
    validateAreaLayout(spellPlacements.layout);
    if (spellPlacements.layout.creatures.length !== ids.length || spellPlacements.layout.creatures.some(row => !ids.includes(row.id))) {
      throw new Error("Area layout must include the whole encounter");
    }
    const casts = spellPlacements.casts;
    if (!casts || Object.getPrototypeOf(casts) !== Object.prototype || Object.keys(casts).some(id => !enemies.includes(id))) throw new Error("Unknown area caster");
    for (const [id, spells] of Object.entries(casts)) {
      if (!spells || Object.getPrototypeOf(spells) !== Object.prototype) throw new Error("Invalid placed spell list");
      const creature = creatures[enemies.indexOf(id)], selected = [...(creature.spellInfo?.cantrips || []), ...(creature.spellInfo?.leveled || [])];
      for (const [name, placements] of Object.entries(spells)) {
        const spell = selected.find(row => row.name === name);
        if (!spell || Object.hasOwn(targets[id] || {}, name)) throw new Error("Unknown or ambiguous placed spell");
        if (Array.isArray(placements)) {
          const result = spellPlacementTargets(spell, id, spellPlacements.layout, placements);
          (placed[id] ??= {})[name] = result;
          (targets[id] ??= {})[name] = result.targetIds;
        } else {
          if (!placements || Object.getPrototypeOf(placements) !== Object.prototype || Object.keys(placements).some(key => key !== "choices")
            || !Array.isArray(placements.choices) || !placements.choices.length || placements.choices.length > 32) throw new Error("Invalid placement choices");
          const choices = [], seen = new Set();
          for (const templates of placements.choices) {
            const result = spellPlacementTargets(spell, id, spellPlacements.layout, templates), key = JSON.stringify([...result.targetIds].sort());
            if (seen.has(key) || !result.targetIds.length) continue;
            seen.add(key); choices.push(result);
          }
          (placed[id] ??= {})[name] = { choices };
          (targets[id] ??= {})[name] = choices.length ? { choices: choices.map(row => row.targetIds) } : [];
        }
      }
    }
  }
  const target = { count: party.length, ac: party.reduce((sum, row) => sum + row.ac, 0) / party.length,
    saves: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(key => [key,
      party.reduce((sum, row) => sum + (row.saves?.[key] ?? 0), 0) / party.length])) };
  if (party.some(row => row.preparedSaves !== undefined)) target.defenses = party.map(combatDefenses);
  if (Object.keys(targets).length) target.actors = [...party, ...creatures.map((creature, index) => ({
    id: enemies[index], side: "enemy", ac: creature.stats.ac,
    saves: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(key => [key, Math.floor(((creature.stats[key] ?? 10) - 10) / 2)])),
    resistances: creature.resistances, immunities: creature.immunities, vulnerabilities: creature.vulnerabilities
  }))];
  return creatures.map((creature, index) => {
    const actorId = `npc-${index}`;
    const actionTargets = Object.fromEntries(creature.actions.filter(row => row.action_type === "save" && row.aoe_targets)
      .map(row => [row.id, access === "clustered" ? Math.min(party.length, Math.ceil(row.aoe_targets)) : 1]));
    const controlTargets = Object.fromEntries(creature.actions.map(row => asControl(creature, row)).filter(row => row.control?.conditions)
      .map(row => [row.id, access === "clustered" ? ids.filter(id => id !== actorId) : [party[0].id]]));
    const auraTargets = Object.fromEntries(creature.actions.filter(row => row.aura).map(row => [row.id,
      party.map(actor => ({ id: actor.id, rounds: access === "clustered" ? Array.from({ length: maxRounds }, (_, i) => i + 1) : [] }))]));
    const reactionTargets = Object.fromEntries(creature.traits.filter(row => row.id === "elemental_discharge")
      .map(row => [row.id, access === "clustered" ? ids : [actorId]]));
    const hazardTargets = HAZARDS.includes(creature.boss?.shift?.key) ? party.filter(actor => access === "clustered"
      || actor.actions?.some(action => (action.attackProfile?.type ?? action.attackType) === "melee")).map(actor => actor.id) : null;
    const declarations = { rounds, actorId, actionTargets, controlTargets, auraTargets, reactionTargets, legendary: true, saveRounding, ...(hazardTargets ? { hazardTargets } : {}) };
    if (Object.hasOwn(targets, actorId)) declarations.spellTargets = targets[actorId];
    const built = npcDirectRoutines(creature, target, declarations), drain = knockoutHealing(creature);
    if (drain) built.combat.knockoutHealing = { amount: drain, nearby: access === "clustered" ? ids.filter(id => id !== actorId) : [] };
    return { declarations, ...built, ...profile, ...(placed[actorId] ? { areaPlacements: placed[actorId] } : {}) };
  });
}
