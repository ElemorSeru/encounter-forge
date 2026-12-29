import { getCustomContent, deleteCustomEntry, setCustomEntryEnabled, exportCustomContent, importCustomContent, registerCacheInvalidator, savesWaiting } from "./custom-content.js";
import EncounterForgeExportDialog from "./export-dialog.js";
import { escapeHTML } from "./compat.js";
import { showWindow, pinAutoHeight } from "./utils.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const KIND_LABELS = {
  traits: "ENCOUNTERFORGE.CustomContent.Traits",
  actions: "ENCOUNTERFORGE.CustomContent.Actions",
  spells: "ENCOUNTERFORGE.CustomContent.Spells"
};

function capitalize(str) {
  // older exports could serialize category as an array; take first string
  if (Array.isArray(str)) str = str.find(value => typeof value === "string" && value) ?? str[0];
  if (typeof str !== "string" || !str) return str;
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function entryCategoryLabel(kind, entry) {
  if (kind === "spells") {
    return entry.cantrip
      ? game.i18n.localize("ENCOUNTERFORGE.Export.Cantrip")
      : game.i18n.localize("ENCOUNTERFORGE.CustomContent.Spell");
  }
  return game.i18n.localize(`ENCOUNTERFORGE.Category.${capitalize(entry.category)}`);
}

const DIALOG_ID = "encounter-forge-custom-content-dialog";

registerCacheInvalidator(() => {
  const app = foundry.applications.instances.get(DIALOG_ID);
  if (!app?.rendered || savesWaiting()) return;
  const body = app.element?.querySelector(".window-content");
  const top = body?.scrollTop ?? 0;
  app.render().then(() => {
    const again = app.element?.querySelector(".window-content");
    if (again) again.scrollTop = top;
  });
});

export default class EncounterForgeCustomContentDialog extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: DIALOG_ID,
    classes: ["encounter-forge", "themed", "theme-dark"],
    window: {
      title: "ENCOUNTERFORGE.CustomContent.Title",
      icon: "fas fa-list",
      resizable: true
    },
    position: { width: 520, height: "auto" },
    actions: {
      closeDialog: EncounterForgeCustomContentDialog._onClose,
      toggleEnabled: EncounterForgeCustomContentDialog._onToggleEnabled,
      resync: EncounterForgeCustomContentDialog._onResync,
      deleteEntry: EncounterForgeCustomContentDialog._onDelete,
      exportContent: EncounterForgeCustomContentDialog._onExport,
      importContent: EncounterForgeCustomContentDialog._onImport
    }
  };

  static PARTS = {
    form: {
      template: "modules/encounter-forge/templates/custom-content-dialog.hbs"
    }
  };

  _onFirstRender(context, options) {
    super._onFirstRender(context, options);
    pinAutoHeight(this);
  }

  async _prepareContext(_options) {
    const data = getCustomContent();

    const groups = Object.entries(KIND_LABELS).map(([kind, labelKey]) => ({
      kind,
      label: game.i18n.localize(labelKey),
      entries: (data[kind] ?? []).map(entry => ({
        id: entry.id,
        kind,
        name: entry.name,
        enabled: entry.enabled !== false,
        categoryLabel: entryCategoryLabel(kind, entry),
        sourceName: entry.sourceName
      }))
    }));

    return {
      groups,
      hasAny: groups.some(g => g.entries.length),
      resyncTooltip: game.i18n.localize("ENCOUNTERFORGE.CustomContent.ReSyncTooltip")
    };
  }

  static async _onToggleEnabled(_event, target) {
    const { id, kind } = target.dataset;
    await setCustomEntryEnabled(kind, id, target.checked);
  }

  static async _onResync(_event, target) {
    const { id, kind } = target.dataset;
    const entry = (getCustomContent()[kind] ?? []).find(e => e.id === id);
    if (!entry) return;

    await showWindow("encounter-forge-export-dialog", () => new EncounterForgeExportDialog({ entry }), open => open.entry?.id === entry.id);
    if (this._exportClosed) Hooks.off("closeEncounterForgeExportDialog", this._exportClosed);
    this._exportClosed = Hooks.once("closeEncounterForgeExportDialog", () => {
      this._exportClosed = null;
      if (this.rendered) this.render();
    });
  }

  static async _onDelete(_event, target) {
    const { id, kind } = target.dataset;
    const entry = (getCustomContent()[kind] ?? []).find(e => e.id === id);
    if (!entry) return;

    const confirmed = await foundry.applications.api.DialogV2.confirm({
      classes: ["encounter-forge", "themed", "theme-dark"],
      position: { width: 400 },
      window: { title: "ENCOUNTERFORGE.CustomContent.DeleteConfirmTitle", icon: "fas fa-trash" },
      content: `<p>${game.i18n.format("ENCOUNTERFORGE.CustomContent.DeleteConfirmBody", { name: escapeHTML(entry.name) })}</p>`,
      yes: { label: "ENCOUNTERFORGE.CustomContent.Delete", icon: "fas fa-trash" },
      no: { label: "ENCOUNTERFORGE.Dialog.Cancel", icon: "fas fa-times" },
      rejectClose: false,
      modal: true
    });
    if (!confirmed) return;
    await deleteCustomEntry(kind, id);
    if (this.rendered) this.render();
  }

  static _onExport(_event, _target) {
    const payload = exportCustomContent();
    const totalEntries = Object.values(payload.data).reduce((sum, list) => sum + list.length, 0);
    if (!totalEntries) {
      ui.notifications.warn(game.i18n.localize("ENCOUNTERFORGE.CustomContent.ExportEmpty"));
      return;
    }

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `encounter-forge-custom-content-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  static _onImport(_event, _target) {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/json,.json";
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;

      try {
        const payload = JSON.parse(await file.text());
        const imported = await importCustomContent(payload);
        if (imported > 0) {
          ui.notifications.info(game.i18n.format("ENCOUNTERFORGE.CustomContent.ImportSuccess", { count: imported }));
          this.render();
        } else {
          ui.notifications.warn(game.i18n.localize("ENCOUNTERFORGE.CustomContent.ImportEmpty"));
        }
      } catch (err) {
        console.error("Encounter Forge | Failed to import custom content", err);
        ui.notifications.error(game.i18n.localize("ENCOUNTERFORGE.CustomContent.ImportError"));
      }
    });
    input.click();
  }

  static _onClose(_event, _target) {
    this.close();
  }
}
