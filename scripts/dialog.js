import { generate } from "./generator.js";
import { crToDisplay, groupLabelCR } from "./cr-engine.js";
import {
  estimatePartyGeneric, estimatePartyFromActors,
  estimateRounds, estimateOutcome, plannedRounds, derivePartyFromActors,
  computeEncounterEnvelope, scaleEnvelope, requestedRounds, heldEnemies, DEFAULT_ROUNDS, MAX_ROUNDS
} from "./combat-estimator.js";
import { crowdBudget, mobSizes, minionDPRAt, MINION_HP, MINION_SHARE } from "./minions.js";
import { minionCalibration } from "./minion-calibration.js";
import { bossLabelCR, bossStretch } from "./solo-boss.js";
import EncounterForgeResultsDialog from "./results-dialog.js";
import { showWindow } from "./utils.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

function outcomeLabel(outcome) {
  const key = outcome.charAt(0).toUpperCase() + outcome.slice(1);
  return game.i18n.localize(`ENCOUNTERFORGE.Outcome.${key}`);
}

async function computeReadout({ pCount, pLevel, eCount, diff, rounds: length, isSolo, calibrate, partyActorIds, crowd = "minions", mobs = 0, locked = false }) {
  const count = isSolo ? 1 : eCount;

  let actors = [];
  if (calibrate && partyActorIds?.length) {
    actors = partyActorIds.map(id => game.actors.get(id)).filter(Boolean);
  }
  if (actors.length) {
    const derived = derivePartyFromActors(actors);
    pCount = derived.playerCount;
    pLevel = derived.playerLevel;
  }

  let partyEstimate = await estimatePartyGeneric(pCount, pLevel);
  if (actors.length) partyEstimate = await estimatePartyFromActors(actors);

  const intensityOffset = game.settings.get("encounter-forge", "combatIntensity") ?? 0;
  const shape = { rounds: length, level: pLevel, players: pCount };
  const held = heldEnemies(partyEstimate, diff, count, { ...shape, intensity: intensityOffset });
  const crowdable = !isSolo && !locked && count > held;
  const crowding = crowdable && (crowd !== "full" || count > 10);
  let envelope = computeEncounterEnvelope(partyEstimate, diff, crowding ? held : Math.min(count, 10), isSolo, intensityOffset, null, shape);
  let groupEstimate = { hp: envelope.groupHP, dpr: envelope.groupDPR };
  if (crowding) {
    const extra = count - held, split = crowdBudget(envelope, computeEncounterEnvelope(partyEstimate, diff, count, false, intensityOffset, null, shape), held, extra);
    const scale = minionCalibration({ level: pLevel, players: pCount, enemies: count, rounds: split.full.rounds, difficulty: diff,
      groups: mobs > 0 ? mobSizes(extra, mobs).length : 0 });
    envelope = scaleEnvelope(split.full, held, scale);
    groupEstimate = { hp: envelope.groupHP + extra * MINION_HP, dpr: envelope.groupDPR + extra * minionDPRAt(split.minion.damage * scale.dpr) };
  }
  const sharers = crowding ? held + MINION_SHARE * (count - held) : Math.min(count, 10);
  const shownCR = isSolo ? bossLabelCR(pLevel, pCount, diff) : groupLabelCR(pLevel, pCount, diff, sharers);

  const rounds = crowding ? plannedRounds(length, diff, intensityOffset)
    : estimateRounds(partyEstimate, groupEstimate, envelope.fit, isSolo ? bossStretch(envelope.rounds) : 1);
  const outcome = estimateOutcome(rounds);

  return {
    cr: crToDisplay(shownCR),
    enemyDPR: groupEstimate.dpr.toFixed(1),
    enemyHP: Math.round(groupEstimate.hp),
    partyDPR: partyEstimate.dpr.toFixed(1),
    partyHP: Math.round(partyEstimate.hp),
    roundsDefeat: rounds.roundsToDefeat,
    roundsThreaten: rounds.roundsToThreaten,
    outcome,
    outcomeLabel: outcomeLabel(outcome),
    derivedParty: actors.length > 0,
    budgetExceeded: !crowdable && (envelope.tooLong || envelope.tooHard),
    crowdable,
    crowding,
    held,
    enemyCount: count,
    playerCount: pCount,
    playerLevel: pLevel
  };
}

function readForm(el) {
  return {
    pCount: parseInt(el.querySelector('[name="playerCount"]')?.value) || 4,
    pLevel: parseInt(el.querySelector('[name="playerLevel"]')?.value) || 1,
    eCount: parseInt(el.querySelector('[name="enemyCount"]')?.value) || 1,
    diff: el.querySelector('[name="difficulty"]')?.value || "medium",
    rounds: requestedRounds(el.querySelector('[name="rounds"]')?.value),
    isSolo: el.querySelector('[name="solo"]')?.checked ?? false,
    calibrate: el.querySelector('[name="calibrate"]')?.checked ?? false,
    crowd: el.querySelector('[name="crowd"]')?.value || "minions",
    mobs: el.querySelector('[name="minionsAs"]')?.value === "mobs" ? Math.clamp(parseInt(el.querySelector('[name="mobGroups"]')?.value) || 1, 1, 19) : 0,
    partyActorIds: [...el.querySelectorAll('[name="partyActors"]:checked')].map(c => c.value)
  };
}

function getPlayerActors(selectedIds) {
  const noOwner = game.i18n.localize("ENCOUNTERFORGE.Dialog.NoOwner");
  return game.actors
    .filter(a => a.hasPlayerOwner)
    .map(a => {
      const owners = game.users.filter(u => !u.isGM && a.testUserPermission(u, "OWNER"));
      return {
        id: a.id,
        name: a.name,
        img: a.img,
        owner: owners.length ? owners.map(u => u.name).join(", ") : noOwner,
        selected: selectedIds.includes(a.id)
      };
    })
    .sort((a, b) => {
      if (a.owner === noOwner && b.owner !== noOwner) return 1;
      if (b.owner === noOwner && a.owner !== noOwner) return -1;
      const ownerCmp = a.owner.localeCompare(b.owner, undefined, { numeric: true });
      return ownerCmp !== 0 ? ownerCmp : a.name.localeCompare(b.name, undefined, { numeric: true });
    });
}

export default class EncounterForgeDialog extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "encounter-forge-dialog",
    classes: ["encounter-forge", "themed", "theme-dark"],
    tag: "form",
    form: {
      handler: EncounterForgeDialog._onSubmit,
      closeOnSubmit: false
    },
    window: {
      title: "ENCOUNTERFORGE.Dialog.Title",
      icon: "fas fa-hat-wizard",
      resizable: false
    },
    position: { width: 980, height: "auto" },
    actions: {
      closeDialog: EncounterForgeDialog._onClose
    }
  };

  static PARTS = {
    form: {
      template: "modules/encounter-forge/templates/generator-dialog.hbs"
    }
  };

  // both injected by openDialogFor(); null when constructed standalone
  constructor(overrides = null, resolveFn = null, options = {}) {
    super(options);
    this.overrides = overrides;
    this._resolveFn = resolveFn;
    this._resolved = false;
  }

  _resolve(value) {
    if (this._resolved) return;
    this._resolved = true;
    this._resolveFn?.(value);
  }

  async close(options) {
    this._generation?.abort();
    this._resolve(null);
    return super.close(options);
  }

  async _prepareContext(_options) {
    const overrides = this.overrides;
    const remember = !overrides && game.settings.get("encounter-forge", "rememberLastUsed");
    const saved = remember ? (game.settings.get("encounter-forge", "lastUsedValues") ?? {}) : {};
    const v = (key, fallback) => saved[key] ?? fallback;

    const diff = v("difficulty", "medium");
    const rounds = requestedRounds(v("rounds", DEFAULT_ROUNDS));
    const theme = v("theme", "any");
    const disposition = v("disposition", -1);
    const playerLimit = 10;
    const playerCount = Math.clamp(parseInt(v("playerCount", 4)) || 4, 1, playerLimit);
    const playerLevel = v("playerLevel", 1);
    const calibrate = v("calibrate", false);
    const partyActorIds = v("partyActorIds", []);

    const enemyCountLocked = !!overrides?.lockEnemyCount;
    const enemyCount = enemyCountLocked
      ? Math.clamp(parseInt(overrides.enemyCount) || 1, 1, 10)
      : Math.clamp(parseInt(v("enemyCount", 1)) || 1, 1, 20);

    const hideSolo = enemyCountLocked && enemyCount > 1;
    const solo = hideSolo ? false : v("solo", false);
    const matching = v("matching", false);
    const crowd = v("crowd", "minions");
    const minionsAs = v("minionsAs", "separate") === "mobs" ? "mobs" : "separate";
    const mobGroups = Math.clamp(parseInt(v("mobGroups", 4)) || 4, 1, 19);

    const showName = !!overrides;
    const nameValue = overrides?.name ?? "";

    this._enemyCountLocked = enemyCountLocked;

    const readout = await computeReadout({
      pCount: playerCount, pLevel: playerLevel, eCount: enemyCount,
      diff, rounds, isSolo: solo, calibrate, partyActorIds, crowd, mobs: minionsAs === "mobs" ? mobGroups : 0, locked: enemyCountLocked
    });

    return {
      playerCount, playerLevel, enemyCount, solo, matching, crowd, minionsAs, mobGroups, calibrate, rounds, maxRounds: MAX_ROUNDS,
      playerLimit,
      enemyCountLocked, hideSolo, showName, nameValue,
      readout,
      playerActors: getPlayerActors(partyActorIds),
      difficulties: [
        { value: "easy", label: game.i18n.localize("ENCOUNTERFORGE.Difficulty.Easy"), selected: diff === "easy" },
        { value: "medium", label: game.i18n.localize("ENCOUNTERFORGE.Difficulty.Medium"), selected: diff === "medium" },
        { value: "hard", label: game.i18n.localize("ENCOUNTERFORGE.Difficulty.Hard"), selected: diff === "hard" },
        { value: "deadly", label: game.i18n.localize("ENCOUNTERFORGE.Difficulty.Deadly"), selected: diff === "deadly" }
      ],
      dispositions: [
        { value: -1, label: game.i18n.localize("ENCOUNTERFORGE.Disposition.Hostile"), selected: disposition === -1 },
        { value: 0, label: game.i18n.localize("ENCOUNTERFORGE.Disposition.Neutral"), selected: disposition === 0 },
        { value: 1, label: game.i18n.localize("ENCOUNTERFORGE.Disposition.Friendly"), selected: disposition === 1 },
        { value: -2, label: game.i18n.localize("ENCOUNTERFORGE.Disposition.Secret"), selected: disposition === -2 }
      ],
      themes: [
        { value: "any", label: game.i18n.localize("ENCOUNTERFORGE.Theme.Any"), selected: theme === "any" },
        { value: "beast", label: game.i18n.localize("ENCOUNTERFORGE.Theme.Beast"), selected: theme === "beast" },
        { value: "undead", label: game.i18n.localize("ENCOUNTERFORGE.Theme.Undead"), selected: theme === "undead" },
        { value: "aberration", label: game.i18n.localize("ENCOUNTERFORGE.Theme.Aberration"), selected: theme === "aberration" },
        { value: "humanoid", label: game.i18n.localize("ENCOUNTERFORGE.Theme.Humanoid"), selected: theme === "humanoid" },
        { value: "elemental", label: game.i18n.localize("ENCOUNTERFORGE.Theme.Elemental"), selected: theme === "elemental" },
        { value: "fiend", label: game.i18n.localize("ENCOUNTERFORGE.Theme.Fiend"), selected: theme === "fiend" },
        { value: "fey", label: game.i18n.localize("ENCOUNTERFORGE.Theme.Fey"), selected: theme === "fey" },
        { value: "construct", label: game.i18n.localize("ENCOUNTERFORGE.Theme.Construct"), selected: theme === "construct" },
        { value: "dragon", label: game.i18n.localize("ENCOUNTERFORGE.Theme.Dragon"), selected: theme === "dragon" },
        { value: "monstrosity", label: game.i18n.localize("ENCOUNTERFORGE.Theme.Monstrosity"), selected: theme === "monstrosity" }
      ]
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const soloBox = this.element.querySelector('[name="solo"]');
    const enemyInput = this.element.querySelector('[name="enemyCount"]');
    const calibrateBox = this.element.querySelector('[name="calibrate"]');
    const matchingBox = this.element.querySelector('[name="matching"]');
    const actorPicker = this.element.querySelector(".ef-actor-picker");

    const syncMatching = () => {
      if (!matchingBox) return;
      const unavailable = (soloBox?.checked ? 1 : parseInt(enemyInput?.value) || 1) < 4;
      const row = matchingBox.closest(".solo-boss-group");
      matchingBox.disabled = unavailable;
      row.classList.toggle("ef-unavailable", unavailable);
      row.title = game.i18n.localize(unavailable ? "ENCOUNTERFORGE.Dialog.MatchingNeeds" : "ENCOUNTERFORGE.Dialog.MatchingHint");
    };

    const sync = () => {
      if (this._enemyCountLocked) {
        enemyInput.disabled = true;
      } else if (soloBox?.checked) {
        enemyInput.value = 1;
        enemyInput.disabled = true;
      } else if (enemyInput) {
        enemyInput.disabled = false;
      }
      syncMatching();
      this._updateReadout();
    };
    if (soloBox && enemyInput) {
      soloBox.addEventListener("change", sync);
      sync();
    } else if (enemyInput && this._enemyCountLocked) {
      enemyInput.disabled = true;
    }

    const syncCalibrate = () => {
      actorPicker?.classList.toggle("ef-collapsed", !calibrateBox?.checked);
      this._updateReadout();
    };
    if (calibrateBox && actorPicker) {
      calibrateBox.addEventListener("change", syncCalibrate);
      syncCalibrate();
    }

    for (const name of ["playerCount", "playerLevel", "enemyCount", "difficulty", "rounds"]) {
      this.element.querySelector(`[name="${name}"]`)?.addEventListener("change", event => {
        const field = event.target;
        if (field.type === "number") field.value = Math.clamp(parseInt(field.value) || Number(field.min), Number(field.min), Number(field.max));
        this._updateReadout();
      });
    }
    actorPicker?.addEventListener("change", () => this._updateReadout());
    enemyInput?.addEventListener("input", syncMatching);
    syncMatching();

    const crowdInput = this.element.querySelector('[name="crowd"]');
    for (const button of this.element.querySelectorAll("[data-crowd]")) {
      button.addEventListener("click", () => {
        const field = button.dataset.crowd === "out" ? enemyInput : crowdInput;
        field.value = button.dataset.crowd === "out" ? this._held : button.dataset.crowd;
        field.dispatchEvent(new Event("input", { bubbles: true }));
        field.dispatchEvent(new Event("change", { bubbles: true }));
        if (field === crowdInput) this._updateReadout();
      });
    }

    const minionsAsInput = this.element.querySelector('[name="minionsAs"]');
    for (const button of this.element.querySelectorAll("[data-minions-as]")) {
      button.addEventListener("click", () => {
        minionsAsInput.value = button.dataset.minionsAs;
        minionsAsInput.dispatchEvent(new Event("change", { bubbles: true }));
        this._syncMobs();
        this._updateReadout();
      });
    }
    this.element.querySelector('[name="mobGroups"]')?.addEventListener("change", event => {
      this._mobGroups = parseInt(event.target.value) || 1;
      this._syncMobs();
      this._updateReadout();
    });

    if (!this.element.dataset.efStaleBound) {
      this.element.dataset.efStaleBound = "1";
      const stale = event => { if (this._generation && event.target.matches?.("input, select")) this._generation.abort(); };
      this.element.addEventListener("input", stale);
      this.element.addEventListener("change", stale);
    }

    this._updateReadout();
  }

  _setBusy(reason, busy) {
    this._busy ??= new Set();
    if (busy) this._busy.add(reason); else this._busy.delete(reason);
    const overlay = this.element?.querySelector("[data-busy]");
    if (overlay) overlay.hidden = !this._busy.size;
    if (this._busy.size) this.element?.setAttribute("aria-busy", "true"); else this.element?.removeAttribute("aria-busy");
  }

  async _updateReadout() {
    const root = this.element;
    if (!root.querySelector(".ef-readout")) return;

    const ticket = this._readoutTicket = (this._readoutTicket ?? 0) + 1;
    const slow = setTimeout(() => this._setBusy("readout", true), 150);
    let readout;
    try {
      readout = await computeReadout({ ...readForm(root), locked: !!this._enemyCountLocked });
    } finally {
      clearTimeout(slow);
      if (ticket === this._readoutTicket) this._setBusy("readout", false);
    }
    if (ticket !== this._readoutTicket || !this.rendered) return;

    const pCountInput = root.querySelector('[name="playerCount"]');
    const pLevelInput = root.querySelector('[name="playerLevel"]');
    if (pCountInput && pLevelInput) {
      const hint = readout.derivedParty ? game.i18n.localize("ENCOUNTERFORGE.Dialog.DerivedFromParty") : "";
      pCountInput.disabled = readout.derivedParty;
      pLevelInput.disabled = readout.derivedParty;
      pCountInput.title = hint;
      pLevelInput.title = hint;
      if (readout.derivedParty) {
        pCountInput.value = readout.playerCount;
        pLevelInput.value = readout.playerLevel;
      }
    }

    root.querySelector('[data-readout="cr"]').textContent = readout.cr;
    root.querySelector('[data-readout="enemy"]').textContent = `${readout.enemyDPR} / ${readout.enemyHP}`;
    root.querySelector('[data-readout="party"]').textContent = `${readout.partyDPR} / ${readout.partyHP}`;
    root.querySelector('[data-readout="rounds"]').textContent = `${readout.roundsDefeat} / ${readout.roundsThreaten}`;

    const budgetNote = root.querySelector("[data-budget-note]");
    if (budgetNote) budgetNote.hidden = !readout.budgetExceeded;

    const prompt = root.querySelector("[data-crowd-prompt]");
    this._held = readout.held;
    if (prompt) {
      prompt.hidden = !readout.crowdable;
      const extra = readout.enemyCount - readout.held, tooMany = readout.enemyCount > 10;
      prompt.querySelector("[data-crowd-question]").textContent = game.i18n.format(
        readout.held === 1 ? "ENCOUNTERFORGE.Dialog.CrowdQuestionOne" : "ENCOUNTERFORGE.Dialog.CrowdQuestion", { held: readout.held, extra });
      for (const button of prompt.querySelectorAll("[data-crowd]")) {
        const on = button.dataset.crowd === (readout.crowding ? "minions" : "full");
        button.classList.toggle("ef-on", on);
        button.setAttribute("aria-pressed", String(on));
      }
      const full = prompt.querySelector('[data-crowd="full"]');
      full.disabled = tooMany;
      full.title = game.i18n.localize(tooMany ? "ENCOUNTERFORGE.Dialog.CrowdFullLimit" : "ENCOUNTERFORGE.Dialog.CrowdFullHint");
      prompt.querySelector('[data-crowd="out"]').title = game.i18n.format("ENCOUNTERFORGE.Dialog.CrowdOutHint", { held: readout.held });
    }

    this._minionCount = readout.crowding ? readout.enemyCount - readout.held : 0;
    this._syncMobs();

    const outcomeEl = root.querySelector('[data-readout="outcome"]');
    outcomeEl.textContent = readout.outcomeLabel;
    outcomeEl.closest(".ef-readout-row").dataset.outcome = readout.outcome;
  }

  _syncMobs() {
    const block = this.element?.querySelector("[data-mobs]");
    if (!block) return;
    const minions = this._minionCount ?? 0, asMobs = this.element.querySelector('[name="minionsAs"]').value === "mobs";
    block.hidden = !minions;
    for (const button of block.querySelectorAll("[data-minions-as]")) {
      const on = (button.dataset.minionsAs === "mobs") === asMobs;
      button.classList.toggle("ef-on", on);
      button.setAttribute("aria-pressed", String(on));
    }
    const row = block.querySelector("[data-mob-groups]"), input = row.querySelector('[name="mobGroups"]');
    row.hidden = !minions || !asMobs;
    if (!minions) return;
    input.max = minions;
    input.value = Math.clamp(this._mobGroups ?? (parseInt(input.value) || 1), 1, minions);
    const sizes = mobSizes(minions, input.value), split = row.querySelector("[data-mob-split]");
    split.textContent = split.title = sizes.length === 1
      ? game.i18n.format("ENCOUNTERFORGE.Dialog.MobSplitOne", { count: sizes[0] })
      : game.i18n.format("ENCOUNTERFORGE.Dialog.MobSplit", { sizes: sizes.join(", ") });
  }

  static async _onSubmit(_event, _form, formData) {
    if (this._generation) return;
    const controller = new AbortController();
    this._generation = controller;
    const submit = this.element.querySelector("button[type=submit]");
    const progress = this.element.querySelector("[data-generation-progress]");
    if (submit) submit.disabled = true;
    this._setBusy("generation", true);
    if (progress) progress.textContent = game.i18n.localize("ENCOUNTERFORGE.Progress.Preparing");
    try {
      const data = foundry.utils.expandObject(formData.object);
      data.solo = !!data.solo;
      data.calibrate = !!data.calibrate;
      // disabled fields are omitted from form data
      data.matching = !!this.element.querySelector('[name="matching"]')?.checked;
      data.disposition = parseInt(data.disposition) ?? -1;
      if (data.solo) data.enemyCount = 1;
      if (data.crowd === "full" && parseInt(data.enemyCount) > 10) data.crowd = "minions";
      data.mobGroups = Math.clamp(parseInt(data.mobGroups) || 1, 1, 19);
      data.mobs = data.minionsAs === "mobs" ? data.mobGroups : 0;

      if (this.overrides?.lockEnemyCount) {
        data.enemyCount = Math.clamp(parseInt(this.overrides.enemyCount) || 1, 1, 10);
        data.crowd = "full";
      }

      let partyActorIds = data.partyActors ?? [];
      if (!Array.isArray(partyActorIds)) partyActorIds = [partyActorIds];
      data.partyActorIds = partyActorIds;
      delete data.partyActors;

      if (data.calibrate && partyActorIds.length) {
        const actors = partyActorIds.map(id => game.actors.get(id)).filter(Boolean);
        if (actors.length) {
          const derived = derivePartyFromActors(actors);
          data.playerCount = derived.playerCount;
          data.playerLevel = derived.playerLevel;
        }
      }

      if (this.overrides) {
        data.name = (data.overrideName ?? "").trim() || undefined;
        delete data.overrideName;
        if (this.overrides.img) data.img = this.overrides.img;
        if (this.overrides.tokenImg) data.tokenImg = this.overrides.tokenImg;
      } else if (game.settings.get("encounter-forge", "rememberLastUsed")) {
        await game.settings.set("encounter-forge", "lastUsedValues", {
          playerCount: data.playerCount,
          playerLevel: data.playerLevel,
          enemyCount: data.enemyCount,
          difficulty: data.difficulty,
          rounds: requestedRounds(data.rounds),
          theme: data.theme,
          solo: data.solo,
          matching: data.matching,
          crowd: data.crowd,
          minionsAs: data.minionsAs,
          mobGroups: data.mobGroups,
          disposition: data.disposition,
          calibrate: data.calibrate,
          partyActorIds: data.partyActorIds
        });
      }

      const result = await generate(data, { signal: controller.signal, onProgress: state => {
        if (!progress) return;
        progress.textContent = game.i18n.format("ENCOUNTERFORGE.Progress.Creating", state);
      } });
      this._resolve(result);
      this._generation = null;
      await this.close();
      if (result.results?.length) {
        showWindow("encounter-forge-results", () => new EncounterForgeResultsDialog(result), () => false);
      }
    } catch (error) {
      if (error.name !== "AbortError") {
        console.error("Encounter Forge | Generation failed:", error);
        ui.notifications.error(game.i18n.localize("ENCOUNTERFORGE.Notify.Error"));
      }
    } finally {
      this._generation = null;
      if (submit) submit.disabled = false;
      this._setBusy("generation", false);
      if (progress) progress.textContent = "";
    }
  }

  static _onClose(_event, _target) {
    this.close();
  }
}
