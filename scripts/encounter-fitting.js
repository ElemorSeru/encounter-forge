import { readActorCombatOptions } from "./party-activities.js";
import { createCombatRunner } from "./combat-runner.mjs";
import { tuneSelectedParty } from "./party-tune.mjs";
import { nativeSaveProfile } from "./compat.js";

export async function tuneGeneratedEncounter(creatures, actors, budget, { signal } = {}) {
  const saveRounding = nativeSaveProfile();
  if (!saveRounding) return { status: "unavailable", reason: "system-profile" };
  const runner = createCombatRunner();
  try {
    const rules = game.settings.settings.has("dnd5e.rulesVersion") ? game.settings.get("dnd5e", "rulesVersion") : "legacy";
    const snapshots = actors.map(readActorCombatOptions);
    await runner.ready({ signal, timeout: 30000 });
    const seed = Math.floor(Math.random() * 0xffffffff) + 1, start = performance.now();
    // workers can't read the world settings calibration needs
    const result = await tuneSelectedParty(creatures, snapshots, { ...budget, seed, saveRounding, edition: rules === "modern" ? "2024" : "2014", time: 2500 },
      (party, enemies, options) => runner.run(party, enemies, options, { signal, timeout: 6000 }));
    return { status: "tuned", ...result, ms: Math.round(performance.now() - start) };
  } catch (error) {
    if (error.name === "AbortError") throw error;
    console.warn("Encounter Forge | Couldn't fit the encounter to the selected characters:", error);
    return { status: "unavailable", reason: error.message };
  } finally { runner.close(); }
}
