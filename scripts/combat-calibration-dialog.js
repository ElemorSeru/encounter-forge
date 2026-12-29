import { difficultyShare, intensityFactor, estimateOutcome } from "./combat-estimator.js";
import { saveQueue } from "./utils.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const MODULE_ID = "encounter-forge";
const SETTING_KEY = "combatIntensity";
const MIN_OFFSET = -3;
const MAX_OFFSET = 3;

const MAX_SHARE = 1.4;

const DIFFS = ["easy", "medium", "hard", "deadly"];

function offsetDisplay(offset) {
  if (offset > 0) return `+${offset}`;
  return String(offset);
}

function stepLabelKey(offset) {
  if (offset === 0) return "ENCOUNTERFORGE.Calibration.Step.0";
  return offset > 0
    ? `ENCOUNTERFORGE.Calibration.Step.P${offset}`
    : `ENCOUNTERFORGE.Calibration.Step.N${Math.abs(offset)}`;
}

function pipColorClass(offset) {
  if (offset < 0) return "neg";
  if (offset > 0) return "pos";
  return "zero";
}

const barPosition = share => Math.round(Math.min(1, share / MAX_SHARE) * 1000) / 10;

function buildDiffRows(offset) {
  return DIFFS.map(diff => {
    const diffKey = diff.charAt(0).toUpperCase() + diff.slice(1);
    const share = difficultyShare(diff, offset);
    const percent = Math.round(share * 100);
    const outcome = estimateOutcome({ roundsToDefeat: 1, roundsToThreaten: 1 / share });
    return {
      diff,
      label: game.i18n.localize(`ENCOUNTERFORGE.Difficulty.${diffKey}`),
      percent,
      tooltip: game.i18n.format("ENCOUNTERFORGE.Calibration.ShareTip", { percent }),
      width: barPosition(share),
      standardAt: barPosition(difficultyShare(diff, 0)),
      outcome,
      outcomeLabel: game.i18n.localize(`ENCOUNTERFORGE.Outcome.${outcome.charAt(0).toUpperCase() + outcome.slice(1)}`)
    };
  });
}

function clampOffset(value) {
  return Math.clamp(Math.round(Number(value) || 0), MIN_OFFSET, MAX_OFFSET);
}

const _saves = saveQueue(offset => game.settings.set(MODULE_ID, SETTING_KEY, offset));

const currentOffset = () => clampOffset(_saves.unsaved() ?? game.settings.get(MODULE_ID, SETTING_KEY));

function saveStep(next) {
  return _saves.run(() => _saves.send(clampOffset(next(currentOffset()))));
}

export default class EncounterForgeCombatCalibrationDialog extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "encounter-forge-calibration-dialog",
    classes: ["encounter-forge", "themed", "theme-dark"],
    window: {
      title: "ENCOUNTERFORGE.Calibration.Title",
      icon: "fas fa-sliders",
      resizable: false
    },
    position: { width: 480, height: "auto" },
    actions: {
      increment: EncounterForgeCombatCalibrationDialog._onIncrement,
      decrement: EncounterForgeCombatCalibrationDialog._onDecrement,
      setOffset: EncounterForgeCombatCalibrationDialog._onSetOffset,
      resetOffset: EncounterForgeCombatCalibrationDialog._onReset,
      closeDialog: EncounterForgeCombatCalibrationDialog._onClose
    }
  };

  static PARTS = {
    form: {
      template: "modules/encounter-forge/templates/combat-calibration-dialog.hbs"
    }
  };

  async _prepareContext(_options) {
    const offset = currentOffset();

    const pips = [];
    for (let s = MIN_OFFSET; s <= MAX_OFFSET; s++) {
      pips.push({
        step: s,
        active: s === offset,
        colorClass: s === offset ? pipColorClass(s) : ""
      });
    }

    return {
      offset,
      offsetDisplay: offsetDisplay(offset),
      stepLabel: game.i18n.localize(stepLabelKey(offset)),
      damageScale: game.i18n.format("ENCOUNTERFORGE.Calibration.DamageScale", { percent: Math.round(intensityFactor(offset) * 100) }),
      isDefault: offset === 0,
      atMin: offset <= MIN_OFFSET,
      atMax: offset >= MAX_OFFSET,
      pips,
      fullAt: barPosition(1),
      diffRows: buildDiffRows(offset)
    };
  }

  static async _onIncrement(_event, _target) {
    await saveStep(current => current + 1);
  }

  static async _onDecrement(_event, _target) {
    await saveStep(current => current - 1);
  }

  static async _onSetOffset(_event, target) {
    const step = parseInt(target.dataset.step);
    if (isNaN(step) || step < MIN_OFFSET || step > MAX_OFFSET) return;
    await saveStep(() => step);
  }

  static async _onReset(_event, _target) {
    await saveStep(() => 0);
  }

  static _onClose(_event, _target) {
    this.close();
  }
}
