import { crToDisplay } from "./cr-engine.js";
import { pinAutoHeight } from "./utils.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

function outcomeLabel(outcome) {
  const key = outcome.charAt(0).toUpperCase() + outcome.slice(1);
  return game.i18n.localize(`ENCOUNTERFORGE.Outcome.${key}`);
}

export default class EncounterForgeResultsDialog extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "encounter-forge-results",
    classes: ["encounter-forge", "themed", "theme-dark"],
    window: {
      title: "ENCOUNTERFORGE.Results.Title",
      icon: "fas fa-dice-d20",
      resizable: true
    },
    position: { width: 420, height: "auto" },
    actions: {
      openActor: EncounterForgeResultsDialog._onOpenActor,
      closeDialog: EncounterForgeResultsDialog._onClose
    }
  };

  static PARTS = {
    form: {
      template: "modules/encounter-forge/templates/results-dialog.hbs"
    }
  };

  constructor(result, options = {}) {
    super(options);
    this.result = result;
  }

  async _prepareContext(_options) {
    const { results, partyEstimate, groupActual, rounds, outcome, tuning } = this.result;
    const locale = game.i18n.lang === "cn" ? "zh-CN" : game.i18n.lang;
    const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });

    return {
      creatures: results.map(r => ({
        id: r.id,
        name: r.name,
        img: r.img,
        cr: crToDisplay(r.cr),
        minion: !!r.minion,
        mob: r.mob ? game.i18n.format("ENCOUNTERFORGE.Results.Mob", { count: r.mob }) : "",
        kin: r.kin ? game.i18n.format("ENCOUNTERFORGE.Results.Kin", { count: r.kin })
          : r.summons ? game.i18n.format(r.stages > 1 ? "ENCOUNTERFORGE.Results.SummonsTwice" : "ENCOUNTERFORGE.Results.Summons", { count: r.summons }) : "",
        dpr: r.profile.dpr.toFixed(1),
        hp: r.profile.hp,
        ac: r.profile.ac
      })),
      partyDPR: partyEstimate.dpr.toFixed(1),
      partyHP: Math.round(partyEstimate.hp),
      groupDPR: groupActual.dpr.toFixed(1),
      groupHP: Math.round(groupActual.hp),
      groupAC: Math.round(groupActual.ac),
      roundsDefeat: rounds.roundsToDefeat,
      roundsThreaten: rounds.roundsToThreaten,
      outcome,
      tuneStatus: tuning?.status === "tuned" ? game.i18n.format("ENCOUNTERFORGE.Results.Tuned", {
        rounds: new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(tuning.measured.length), drops: percent.format(tuning.measured.drops)
      }) : tuning ? game.i18n.localize("ENCOUNTERFORGE.Results.TuneUnavailable") : null,
      guidance: tuning?.status === "tuned"
        ? game.i18n.format("ENCOUNTERFORGE.Results.Simulated", { count: new Intl.NumberFormat(locale).format(tuning.measured.fights) })
        : game.i18n.localize("ENCOUNTERFORGE.Results.Estimated"),
      budgetExceeded: this.result.budgetFeasible === false,
      bossLength: !!this.result.solo,
      outcomeLabel: outcomeLabel(outcome)
    };
  }

  _onFirstRender(context, options) {
    super._onFirstRender(context, options);
    pinAutoHeight(this);
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    for (const row of this.element.querySelectorAll('.ef-creature-row[data-action="openActor"]')) {
      row.addEventListener("keydown", event => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        row.click();
      });
    }
  }

  static async _onOpenActor(_event, target) {
    const actor = game.actors.get(target.dataset.actorId);
    if (!actor) {
      ui.notifications.warn(game.i18n.localize("ENCOUNTERFORGE.Results.ActorMissing"));
      return;
    }
    const sheet = actor.sheet;
    if (!sheet.rendered) {
      await sheet.render(true);
      return;
    }
    if (sheet.minimized ?? sheet._minimized) await sheet.maximize();
    if (sheet.bringToFront) sheet.bringToFront();
    else sheet.bringToTop?.();
  }

  static _onClose(_event, _target) {
    this.close();
  }
}
