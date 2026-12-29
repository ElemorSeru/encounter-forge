import EncounterForgeDialog from "./dialog.js";
import { generate } from "./generator.js";
import { registerCustomContentSetting, exportCustomContent, importCustomContent } from "./custom-content.js";
import EncounterForgeExportDialog from "./export-dialog.js";
import EncounterForgeCustomContentDialog from "./custom-content-dialog.js";
import EncounterForgeCombatCalibrationDialog from "./combat-calibration-dialog.js";
import { registerUpdateChecker } from "./update-checker.js";
import { applyConditionalDefenses } from "./conditional-defenses.js";
import { attachDamageContext, installFloorConcentration, installEffectRegistryCleanup, recoverLegendaryResistance } from "./compat.js";
import { showWindow, windowOpener } from "./utils.js";
import { captureDamageFloor, applyDamageFloor } from "./hp-floor.js";
import { registerBossShifts } from "./boss-shifts.js";

// Allowed item types to export into Encounter Forge's custom content pools.
const EXPORTABLE_ITEM_TYPES = ["feat", "weapon", "spell"];

class EncounterForgeResetDefaults extends foundry.applications.api.ApplicationV2 {
  async render() {
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      classes: ["encounter-forge", "themed", "theme-dark"],
      position: { width: 400 },
      window: { title: "ENCOUNTERFORGE.Settings.ResetConfirmTitle", icon: "fas fa-rotate-left" },
      content: `<p>${game.i18n.localize("ENCOUNTERFORGE.Settings.ResetConfirmBody")}</p>`,
      yes: { label: "ENCOUNTERFORGE.Settings.ResetLabel", icon: "fas fa-rotate-left" },
      no: { label: "ENCOUNTERFORGE.Dialog.Cancel", icon: "fas fa-times" },
      rejectClose: false,
      modal: true
    });
    if (confirmed) {
      await game.settings.set("encounter-forge", "lastUsedValues", {});
      ui.notifications.info(game.i18n.localize("ENCOUNTERFORGE.Settings.ResetDone"));
    }
    return this;
  }
}

const EncounterForgeCustomContentMenu = windowOpener("encounter-forge-custom-content-dialog", () => new EncounterForgeCustomContentDialog());
const EncounterForgeCombatCalibrationMenu = windowOpener("encounter-forge-calibration-dialog", () => new EncounterForgeCombatCalibrationDialog());

const openGenerator = () => showWindow("encounter-forge-dialog", () => new EncounterForgeDialog(), open => !open.overrides);

const calmQuery = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
Hooks.once("setup", () => {
  const apply = () => {
    const calm = game.settings.get("core", "photosensitiveMode") === true || calmQuery?.matches === true;
    document.body.classList.toggle("ef-calm", calm);
    for (const { window: win } of foundry.applications.detached?.windows?.values() ?? []) win.document.body.classList.toggle("ef-calm", calm);
  };
  apply();
  calmQuery?.addEventListener("change", apply);
});

Hooks.once("init", () => {
  if (game.release.generation < 13) document.body.classList.add("ef-legacy-theme");
  installEffectRegistryCleanup();
  registerCustomContentSetting();
  registerUpdateChecker();
  Hooks.on("dnd5e.renderChatMessage", attachDamageContext);
  Hooks.on("dnd5e.calculateDamage", (actor, damage, options) => {
    applyConditionalDefenses(actor, damage, options);
    captureDamageFloor(actor, damage, options);
  });
  Hooks.on("dnd5e.preApplyDamage", applyDamageFloor);
  Hooks.on("dnd5e.preRestCompleted", recoverLegendaryResistance);
  game.settings.registerMenu("encounter-forge", "resetLastUsed", {
    name: "ENCOUNTERFORGE.Settings.ResetName",
    label: "ENCOUNTERFORGE.Settings.ResetLabel",
    hint: "ENCOUNTERFORGE.Settings.ResetHint",
    icon: "fas fa-rotate-left",
    type: EncounterForgeResetDefaults,
    restricted: false
  });

  game.settings.register("encounter-forge", "defaultFolder", {
    name: "ENCOUNTERFORGE.Settings.FolderName",
    hint: "ENCOUNTERFORGE.Settings.FolderHint",
    scope: "world",
    config: true,
    type: String,
    default: ""
  });

  game.settings.register("encounter-forge", "rememberLastUsed", {
    name: "ENCOUNTERFORGE.Settings.RememberName",
    hint: "ENCOUNTERFORGE.Settings.RememberHint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true
  });

  game.settings.register("encounter-forge", "lastUsedValues", {
    scope: "client",
    config: false,
    type: Object,
    default: {}
  });

  game.settings.registerMenu("encounter-forge", "customContentMenu", {
    name: "ENCOUNTERFORGE.Settings.CustomContentName",
    label: "ENCOUNTERFORGE.Settings.CustomContentLabel",
    hint: "ENCOUNTERFORGE.Settings.CustomContentHint",
    icon: "fas fa-list",
    type: EncounterForgeCustomContentMenu,
    restricted: true
  });

  game.settings.register("encounter-forge", "combatIntensity", {
    scope: "world",
    config: false,
    type: Number,
    default: 0,
    onChange: () => {
      for (const app of foundry.applications.instances.values()) {
        if (!app.rendered) continue;
        if (app instanceof EncounterForgeCombatCalibrationDialog) app.render();
        else if (app instanceof EncounterForgeDialog) app._updateReadout();
      }
    }
  });

  game.settings.registerMenu("encounter-forge", "combatCalibrationMenu", {
    name: "ENCOUNTERFORGE.Settings.CombatCalibrationName",
    label: "ENCOUNTERFORGE.Settings.CombatCalibrationLabel",
    hint: "ENCOUNTERFORGE.Settings.CombatCalibrationHint",
    icon: "fas fa-sliders",
    type: EncounterForgeCombatCalibrationMenu,
    restricted: true
  });

  registerBossShifts();
});

const RETIRED_SETTINGS = ["balancePreview", "dprFirstDamage"];
async function removeRetiredSettings() {
  if (game.user !== game.users.activeGM) return;
  const stored = RETIRED_SETTINGS.map(key => game.settings.storage.get("world").getSetting(`encounter-forge.${key}`)).filter(Boolean);
  if (!stored.length) return;
  try { await stored[0].constructor.deleteDocuments(stored.map(setting => setting.id)); }
  catch (error) { console.warn("Encounter Forge | Couldn't clear retired settings:", error); }
}

Hooks.once("ready", () => {
  const mod = game.modules.get("encounter-forge");
  if (!mod) return;
  installFloorConcentration();
  removeRetiredSettings();

  mod.api = {
    openDialog: openGenerator,
    openDialogFor: (overrides = null) => new Promise((resolve) => {
      showWindow("encounter-forge-dialog", () => new EncounterForgeDialog(overrides, resolve), () => false).catch(error => {
        console.error("Encounter Forge | Couldn't open the generator:", error);
        resolve(null);
      });
    }),
    generate: (options = {}, controls = {}) => generate(options, controls),
    exportCustomContent: () => exportCustomContent(),
    importCustomContent: (payload) => importCustomContent(payload)
  };

  if (game.user.isGM) {
    console.log(
      "Encounter Forge | Ready\n" +
      "  API: game.modules.get('encounter-forge').api.generate(options)\n" +
      "  API: game.modules.get('encounter-forge').api.importCustomContent(payload) - load a content pack\n" +
      "  Hooks: encounterForge.generationStarted | encounterForge.creatureCreated | encounterForge.encounterComplete"
    );
  }
});

Hooks.on("renderActorDirectory", (app, html) => {
  if (!game.user.isGM) return;
  const el = html instanceof HTMLElement ? html : html[0];
  if (!el || el.querySelector(".encounter-forge-sidebar-btn")) return;
  const actions = el.querySelector(".header-actions");
  if (!actions) return;

  const generateBtn = document.createElement("button");
  generateBtn.className = "encounter-forge-sidebar-btn";
  generateBtn.title = game.i18n.localize("ENCOUNTERFORGE.Controls.Generate");
  generateBtn.innerHTML = `<i class="fas fa-hat-wizard"></i> ${game.i18n.localize("ENCOUNTERFORGE.Controls.Generate")}`;
  generateBtn.addEventListener("click", openGenerator);
  actions.append(generateBtn);

  const customContentBtn = document.createElement("button");
  customContentBtn.className = "encounter-forge-sidebar-btn encounter-forge-custom-content-btn";
  customContentBtn.title = game.i18n.localize("ENCOUNTERFORGE.Controls.CustomContent");
  customContentBtn.innerHTML = `<i class="fas fa-list"></i> ${game.i18n.localize("ENCOUNTERFORGE.Controls.CustomContent")}`;
  customContentBtn.addEventListener("click", () => showWindow("encounter-forge-custom-content-dialog", () => new EncounterForgeCustomContentDialog()));
  actions.append(customContentBtn);
});

function addExportHeaderButton(app) {
  if (!game.user.isGM) return;
  if (!EXPORTABLE_ITEM_TYPES.includes(app.document?.type)) return;

  const root = app.element instanceof HTMLElement ? app.element : app.element?.[0];
  const header = root?.querySelector(".window-header");
  if (!header || header.querySelector(".encounter-forge-export-btn")) return;

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "header-control encounter-forge-export-btn";
  btn.dataset.tooltip = game.i18n.localize("ENCOUNTERFORGE.Export.HeaderButton");
  btn.innerHTML = '<i class="fas fa-file-export"></i>';
  btn.addEventListener("click", event => {
    event.preventDefault();
    const item = app.document;
    showWindow("encounter-forge-export-dialog", () => new EncounterForgeExportDialog({ item }), open => open.sourceItem?.uuid === item.uuid);
  });

  const title = header.querySelector(".window-title");
  if (title) title.after(btn);
  else header.prepend(btn);
}

Hooks.on("renderItemSheet5e2", addExportHeaderButton);
Hooks.on("renderItemSheet5e", addExportHeaderButton);

