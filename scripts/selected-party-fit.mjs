import { planCharacter } from "./party-policy.mjs";
import { encounterNPCs } from "./encounter-access.mjs";
import { formationContext } from "./area-formation.mjs";

export function prepareSelectedParty(snapshots, creatures, { edition, context, access = "outside", saveRounding = "per-type", areaTargets = 1, healAt = 0.5 }) {
  if (!Array.isArray(snapshots) || !snapshots.length || snapshots.length > 10
    || new Set(snapshots.map(row => row.id)).size !== snapshots.length
    || snapshots.some(row => row.type !== "character" || !row.id || row.errors.length || row.defenses.errors.length || !row.preparedInitiative)) {
    throw new Error("Selected characters have incomplete prepared inputs");
  }
  if (!["inside", "outside"].includes(access) || context?.targets !== snapshots.length) throw new Error("Selected party context doesn't match");
  context = formationContext(creatures, snapshots.map(row => row.id), context);
  const defenses = snapshots.map(row => ({ ...row.defenses.defense, id: row.id, side: "party", preparedSaves: row.defenses.preparedSaves }));
  const enemies = encounterNPCs(creatures, defenses, { rounds: context.rounds, access: access === "inside" ? "clustered" : "separated", saveRounding,
    ...(context.spellTargets !== undefined ? { spellTargets: context.spellTargets } : {}),
    ...(context.spellPlacements !== undefined ? { spellPlacements: context.spellPlacements } : {}) })
    .map(row => row.combat);
  const characters = snapshots.map(snapshot => {
    const compiled = planCharacter(snapshot, enemies, { edition, areaTargets, healAt });
    return { id: snapshot.id, name: snapshot.name, ...compiled };
  });
  return { party: characters.map(row => row.combat), characters: characters.map(({ combat, ...row }) => row), context,
    assumptions: ["Character choices are ranked against the initial generated defenses", "Declared target access and healing policy",
      "Unsupported character and NPC mechanics aren't included in outcome estimates"] };
}
