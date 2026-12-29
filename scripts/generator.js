import { crToDisplay, crToNumber, halfCR, groupStatCR, groupLabelCR } from "./cr-engine.js";
import { assembleCreature } from "./creature-assembler.js";
import { createActor } from "./actor-creator.js";
import { calibrateCreature, budgetHP } from "./calibrator.js";
import { allocateHitPoints, allocateDamage } from "./encounter-budget.js";
import { encounterKits } from "./encounter-kit.js";
import { tuneGeneratedEncounter } from "./encounter-fitting.js";
import { crowdBudget, minionSheet, minionDPR, mobSizes, mobSheet, mobDPR, callsKin, kinBudget, kinFor, summonSheet, MINION_HP, MINION_SHARE, KIN_COUNT } from "./minions.js";
import { minionCalibration } from "./minion-calibration.js";
import { BOSS_DIFFICULTIES, bossStatCR, bossLabelCR, bossStretch, shiftValues, shiftBudget, SUMMONS } from "./solo-boss.js";
import {
  estimatePartyGeneric, estimatePartyFromActors, estimateCreatureProfile,
  estimateRounds, estimateOutcome, plannedRounds, derivePartyFromActors,
  computeEncounterEnvelope, scaleEnvelope, nearestCRForStats, heldEnemies, MIN_ENEMY_HP, MIN_ENEMY_DPR
} from "./combat-estimator.js";

async function generate({ playerCount, playerLevel, enemyCount, difficulty, rounds: requestedLength, theme, name, img, tokenImg, solo, matching = false, crowd = "full", mobs = 0, disposition, folder, calibrate, partyActorIds, balancePreview } = {}, { signal, onProgress, fit = true, tune = fit ? tuneGeneratedEncounter : null } = {}) {
  if (signal?.aborted) throw new DOMException("Encounter generation canceled", "AbortError");
  if (balancePreview !== undefined) console.warn("Encounter Forge | The balancePreview option was retired and is ignored.");
  let pCount = Math.clamp(parseInt(playerCount) || 4, 1, 10);
  let pLevel = Math.clamp(parseInt(playerLevel) || 1, 1, 20);
  const eCount = Math.clamp(parseInt(enemyCount) || 1, 1, crowd === "minions" ? 20 : 10);
  const diff = difficulty || "medium";
  const faction = theme || "any";
  const isSolo = !!solo;
  const isCalibrated = !!calibrate;
  let total = isSolo ? 1 : eCount;

  let partyActors = [];
  if (isCalibrated && partyActorIds?.length) {
    partyActors = partyActorIds.map(id => game.actors.get(id)).filter(Boolean);
    if (partyActors.length) {
      const derived = derivePartyFromActors(partyActors);
      pCount = derived.playerCount;
      pLevel = derived.playerLevel;
    }
  }

  const partyEstimate = partyActors.length
    ? await estimatePartyFromActors(partyActors)
    : await estimatePartyGeneric(pCount, pLevel);

  // targetCR picks a tier, not to set final HP or DPR
  const intensityOffset = game.settings.get("encounter-forge", "combatIntensity") ?? 0;
  const shape = { rounds: requestedLength, level: pLevel, players: pCount };
  const held = heldEnemies(partyEstimate, diff, total, { ...shape, intensity: intensityOffset });
  const crowded = crowd === "minions" && !isSolo && total > held;
  if (!crowded) total = Math.min(total, 10);
  const count = crowded ? held : total, minionCount = total - count;
  const groups = crowded && mobs > 0 ? mobSizes(minionCount, mobs).length : 0, planned = count + (groups || minionCount);
  const budgetAt = intensity => {
    const full = computeEncounterEnvelope(partyEstimate, diff, count, isSolo, intensity, null, shape);
    if (!crowded) return { envelope: full, minion: null };
    const split = crowdBudget(full, computeEncounterEnvelope(partyEstimate, diff, total, false, intensity, null, shape), count, minionCount);
    return { envelope: split.full, minion: split.minion };
  };
  let { envelope, minion } = budgetAt(intensityOffset);
  const sharers = count + (crowded ? MINION_SHARE * minionCount : 0);
  const targetCR = isSolo ? bossStatCR(pLevel) : groupStatCR(pLevel, pCount, sharers);
  const shownCR = isSolo ? bossLabelCR(pLevel, pCount, diff) : groupLabelCR(pLevel, pCount, diff, sharers);

  ui.notifications.info(
    game.i18n.format("ENCOUNTERFORGE.Notify.Generating", { cr: crToDisplay(shownCR) })
  );

  Hooks.callAll("encounterForge.generationStarted", {
    playerCount: pCount,
    playerLevel: pLevel,
    enemyCount: eCount,
    difficulty: diff,
    requestedRounds: envelope.rounds,
    theme: faction,
    targetCR: shownCR,
    solo: isSolo,
    matching: !!matching,
    minions: minionCount,
    mobs: groups,
    calibrate: isCalibrated,
    // retired settings are still read by integrations
    dprFirst: false,
    balancePreview: false, estimation: null
  });

  const boss = isSolo ? { level: pLevel, rounds: envelope.rounds, players: pCount, characterHP: partyEstimate.hp / pCount, difficulty: diff,
    ratios: Object.fromEntries(BOSS_DIFFICULTIES.map(d => [d, computeEncounterEnvelope(partyEstimate, d, 1, true, intensityOffset, null, shape).perEnemyDPR / envelope.perEnemyDPR])) } : null;
  const assemble = kit => assembleCreature(targetCR, faction, name, isSolo, false, undefined, null, boss ? { ...kit, boss } : kit);
  const prepared = [], typeOf = [], roles = [];
  for (const [type, kit] of encounterKits(count, isSolo, pLevel).entries()) {
    try {
      for (let i = 0; i < kit.members; i++) {
        const copy = matching && i > 0;
        const creature = copy ? structuredClone(prepared.at(-1)) : await assemble({ ...kit, avoidRoles: [...roles], players: pCount });
        if (!copy) roles.push(creature.chassisType);
        prepared.push(creature);
        typeOf.push(matching ? type : prepared.length);
      }
    } catch (err) { console.error("Encounter Forge | Error generating creature:", err); }
  }
  let minionBase = null;
  if (crowded) {
    try { minionBase = await assembleCreature(targetCR, faction, null, false, false, undefined, null, { minion: true, control: false }); }
    catch (err) { console.error("Encounter Forge | Error generating creature:", err); }
  }
  let kinBase = null;
  if (prepared.some(callsKin)) {
    try {
      kinBase = await assembleCreature(halfCR(targetCR), faction, null, false, true, undefined, null, { minion: true, control: false });
    }
    catch (err) { console.error("Encounter Forge | Error generating creature:", err); }
  }
  const caller = isSolo ? prepared.find(creature => SUMMONS.includes(creature.boss?.shift?.key)) : null;
  if (caller) {
    try { caller.summonBase = await assembleCreature(halfCR(targetCR), faction, null, false, true, undefined, null, { minion: true, control: false }); }
    catch (err) { console.error("Encounter Forge | Error generating creature:", err); }
  }
  const sheets = new Map();
  let tuning = null;
  if (tune && partyActors.length && prepared.length === count && (!crowded || minionBase)) {
    const neutral = intensityOffset ? budgetAt(0) : { envelope, minion };
    tuning = await tune(prepared, partyActors, { hp: neutral.envelope.groupHP, dpr: neutral.envelope.groupDPR, bias: envelope.requestedDPR / neutral.envelope.requestedDPR,
      minimum: { hp: MIN_ENEMY_HP * count, dpr: MIN_ENEMY_DPR * count }, rounds: envelope.rounds, difficulty: diff, solo: isSolo,
      ...(minionBase ? { minions: { creature: minionBase, count: minionCount, groups, ...neutral.minion } } : {}), ...(kinBase ? { kin: kinBase } : {}) }, { signal });
    if (tuning?.status === "tuned") {
      envelope = scaleEnvelope(neutral.envelope, count, tuning);
      if (minion) minion = { damage: neutral.minion.damage * tuning.dpr };
    }
  }
  if (minionBase && tuning?.status !== "tuned") {
    const scale = minionCalibration({ level: pLevel, players: pCount, enemies: total, rounds: envelope.rounds, difficulty: diff, groups });
    envelope = scaleEnvelope(envelope, count, scale);
    minion = { damage: minion.damage * scale.dpr };
  }
  const minionStats = minionBase ? minionSheet(minionBase, minion) : null;
  const hitPoints = allocateHitPoints(prepared, envelope.groupHP * prepared.length / count);
  const damage = allocateDamage(prepared, envelope.groupDPR * prepared.length / count, null);
  const actors = [], created = [], art = new Map();
  const results = [];
  const cancel = async () => {
    if (!signal?.aborted) return;
    if (created.length) await Actor.deleteDocuments(created.map(actor => actor.id));
    throw new DOMException("Encounter generation canceled", "AbortError");
  };
  await cancel();
  for (let i = 0; i < prepared.length; i++) {
    try {
      let creature = prepared[i];
      creature.img = img || null;
      creature.tokenImg = tokenImg || null;
      creature.solo = isSolo;
      creature.disposition = disposition ?? CONST.TOKEN_DISPOSITIONS.HOSTILE;
      creature.folder = folder ?? null;
      creature.openSheet = total === 1;

      const budget = shiftBudget(creature, { hp: hitPoints[i], dpr: damage[i].target }), own = kinBase && callsKin(creature) ? kinBudget(budget) : budget;
      const traded = Math.round(hitPoints[i]) - Math.round(budget.hp);
      const fight = { rounds: envelope.rounds, enemies: count };
      if (sheets.has(typeOf[i])) {
        creature = prepared[i] = structuredClone(sheets.get(typeOf[i]));
        creature.stats.hp = budgetHP(creature, { ...own, fight });
      }
      else {
        await calibrateCreature(creature, { ...own, fight }, null);
        if (own.kin) {
          creature.kin = kinFor(creature, kinBase);
          await calibrateCreature(creature.kin, { ...own.kin, fight }, null);
        }
        sheets.set(typeOf[i], creature);
      }
      const shared = art.get(typeOf[i]);
      if (shared) Object.assign(creature, { img: img || shared.img, tokenImg: tokenImg || shared.token });

      creature.builtCR ??= creature.cr;
      creature.cr = shownCR;
      const profile = estimateCreatureProfile(creature, null);
      const actor = await createActor(creature);
      if (actor) {
        if (!shared) art.set(typeOf[i], { img: actor.img, token: actor.prototypeToken?.texture?.src || null });
        created.push(actor);
        actors.push(actor);
        results.push({ id: actor.id, name: creature.name, img: actor.img, cr: creature.cr, profile, healing: (creature.hpFit?.healing ?? 0) + traded });

        if (creature.kin) {
          try {
            const kin = { ...structuredClone(creature.kin), called: KIN_COUNT, img: null, tokenImg: null, solo: false,
              disposition: disposition ?? CONST.TOKEN_DISPOSITIONS.HOSTILE, folder: folder ?? null, openSheet: total === 1 };
            kin.name = game.i18n.format("ENCOUNTERFORGE.Generated.KinActor", { name: creature.name });
            const lesser = estimateCreatureProfile(kin, null);
            const companion = await createActor(kin);
            if (companion) {
              created.push(companion);
              results.push({ id: companion.id, name: kin.name, img: companion.img, cr: kin.cr, kin: KIN_COUNT,
                profile: { hp: KIN_COUNT * lesser.hp, ac: lesser.ac, dpr: KIN_COUNT * lesser.dpr }, healing: KIN_COUNT * (kin.hpFit?.healing ?? 0) });
            }
          } catch (err) {
            console.error("Encounter Forge | Failed to generate summon companion:", err);
          }
        }

        if (creature.summonBase) {
          try {
            const { count } = shiftValues(creature.boss.shift, creature), stages = creature.boss.shift.stages.length;
            const summon = { ...summonSheet(creature.summonBase, creature, count), img: null, tokenImg: null, solo: false, openSheet: false,
              disposition: disposition ?? CONST.TOKEN_DISPOSITIONS.HOSTILE, folder: folder ?? null, summonOf: actor.id, summons: { count, stages } };
            summon.cr = await nearestCRForStats(summon.stats.hp, minionDPR(summon));
            summon.name = game.i18n.format(`ENCOUNTERFORGE.Shift.${creature.boss.shift.key === "rally" ? "Rally" : "DeadRise"}.Actor`, { name: creature.name });
            const called = await createActor(summon);
            if (called) {
              created.push(called);
              results.push({ id: called.id, name: summon.name, img: called.img, cr: summon.cr, summons: count, stages, profile: estimateCreatureProfile(summon, null) });
            }
          } catch (err) {
            console.error("Encounter Forge | Failed to generate summoned minions:", err);
          }
        }
      }
    } catch (err) {
      console.error("Encounter Forge | Error generating creature:", err);
      ui.notifications.error(game.i18n.localize("ENCOUNTERFORGE.Notify.Error"));
    }
    onProgress?.({ phase: "creating", completed: actors.length, total: planned });
    await cancel();
  }

  if (minionStats) {
    minionStats.cr = groupLabelCR(pLevel, pCount, diff, sharers, MINION_SHARE);
    const sheetsMade = groups ? mobSizes(minionCount, groups).map((size, i) => {
      const mob = mobSheet(minionStats, size);
      mob.cr = groupLabelCR(pLevel, pCount, diff, sharers, MINION_SHARE * size);
      return { ...mob, name: game.i18n.format("ENCOUNTERFORGE.Generated.MobActor", { name: minionStats.name, n: i + 1 }) };
    }) : Array.from({ length: minionCount }, (_, i) => ({ ...structuredClone(minionStats), name: `${minionStats.name} ${i + 1}` }));
    let look = null;
    for (const made of sheetsMade) {
      try {
        const creature = { ...made, minionName: minionStats.name, img: img || look?.img || null, tokenImg: tokenImg || look?.token || null,
          solo: false, disposition: disposition ?? CONST.TOKEN_DISPOSITIONS.HOSTILE, folder: folder ?? null, openSheet: false };
        const actor = await createActor(creature);
        if (actor) {
          look ??= { img: actor.img, token: actor.prototypeToken?.texture?.src || null };
          created.push(actor);
          actors.push(actor);
          results.push({ id: actor.id, name: creature.name, img: actor.img, cr: creature.cr, minion: true, ...(creature.mob ? { mob: creature.mob } : {}),
            profile: { hp: creature.stats.hp, ac: creature.stats.ac, dpr: creature.mob ? mobDPR(creature) : minionDPR(creature) } });
        }
      } catch (err) {
        console.error("Encounter Forge | Error generating creature:", err);
        ui.notifications.error(game.i18n.localize("ENCOUNTERFORGE.Notify.Error"));
      }
      onProgress?.({ phase: "creating", completed: actors.length, total: planned });
      await cancel();
    }
  }

  const opening = results.filter(r => !r.summons);
  const groupActual = opening.reduce((acc, r) => {
    acc.hp += r.profile.hp;
    acc.dpr += r.profile.dpr;
    acc.ac += r.profile.ac;
    return acc;
  }, { hp: 0, ac: 0, dpr: 0 });
  // average it so creature order doesn't change it
  if (opening.length) groupActual.ac /= opening.length;

  const fits = tuning?.status === "tuned" || !(envelope.tooLong || envelope.tooHard);
  const budgetFeasible = crowded ? actors.length === planned && !tuning?.missed
    : fits && actors.length === count && groupActual.dpr <= envelope.groupDPR * 1.35 + count * 0.5
      && groupActual.hp <= envelope.groupHP * 1.35 + count * 2 && !tuning?.missed;

  const members = results.filter(row => row.minion).reduce((sum, row) => sum + (row.mob ?? 1), 0);
  const groupExpected = { hp: envelope.groupHP + (minionStats ? minionCount * MINION_HP : 0),
    dpr: envelope.groupDPR + (minionStats ? minionCount * minionDPR(minionStats) : 0), ac: groupActual.ac };
  const healed = results.reduce((sum, row) => sum + (row.healing ?? 0), 0);
  const rounds = crowded ? plannedRounds(envelope.rounds, diff, intensityOffset)
    : estimateRounds(partyEstimate, { ...groupActual, hp: groupActual.hp + healed }, envelope.fit, isSolo ? bossStretch(envelope.rounds) : 1);
  const outcome = estimateOutcome(rounds);

  Hooks.callAll("encounterForge.encounterComplete", {
    actors,
    theme: faction,
    targetCR: shownCR,
    count: actors.length,
    minions: members,
    mobs: results.filter(row => row.mob).length,
    solo: isSolo,
    calibrate: isCalibrated,
    dprFirst: false,
    results, partyEstimate, groupActual, groupExpected, rounds, outcome, requestedRounds: envelope.rounds,
    balancePreview: false, budgetFeasible, estimation: null, ...(tuning ? { tuning } : {})
  });

  actors.results = results;
  actors.partyEstimate = partyEstimate;
  actors.groupActual = groupActual;
  actors.groupExpected = groupExpected;
  actors.rounds = rounds;
  actors.outcome = outcome;
  actors.targetCR = shownCR;
  actors.solo = isSolo;
  actors.balancePreview = false;
  actors.budgetFeasible = budgetFeasible;
  actors.minions = members;
  actors.mobs = results.filter(row => row.mob).length;
  actors.estimation = null;
  if (tuning) actors.tuning = tuning;

  return actors;
}

export { generate };
