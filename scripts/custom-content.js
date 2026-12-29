import { saveQueue } from "./utils.js";

const MODULE_ID = "encounter-forge";
const SETTING_KEY = "customContent";
const EXPORT_KINDS = ["traits", "actions", "spells"];
const EXPORT_FORMAT_VERSION = 1;

const _invalidators = [];
const _saves = saveQueue(data => game.settings.set(MODULE_ID, SETTING_KEY, data));
let _queued = 0;

function registerCustomContentSetting() {
  game.settings.register(MODULE_ID, SETTING_KEY, {
    scope: "world",
    config: false,
    type: Object,
    default: { traits: [], actions: [], spells: [] },
    onChange: () => invalidateContentCaches()
  });
}

function registerCacheInvalidator(fn) {
  _invalidators.push(fn);
}

function invalidateContentCaches() {
  for (const fn of _invalidators) fn();
}

// up to 2.3.0 a blank limit was saved as 0
function upgradeEntry(entry) {
  const lists = [entry.tags, entry.chassis_affinity].filter(Array.isArray);
  const old = lists.some(list => list.includes(null));
  const clone = entry._fullClone;
  const from3x = clone?._id && (clone.system?.actionType || clone.system?.activation?.type) && !Object.keys(clone.system.activities ?? {}).length;
  if (!old && !from3x) return entry;
  const next = { ...entry };
  if (old) {
    if (Array.isArray(next.tags)) next.tags = next.tags.filter(Boolean);
    if (Array.isArray(next.chassis_affinity)) next.chassis_affinity = next.chassis_affinity.filter(Boolean);
    if (next.chassis_affinity?.length === 0) next.chassis_affinity = ["any"];
    if (next.cr_min === 0) delete next.cr_min;
    if (next.cr_max === 0) delete next.cr_max;
  }
  // dnd5e only migrates 3.x items that have an id
  if (from3x) next._fullClone = CONFIG.Item.documentClass.migrateData(foundry.utils.deepClone(clone));
  return next;
}

function getCustomContent() {
  const data = _saves.unsaved() ?? game.settings.get(MODULE_ID, SETTING_KEY) ?? {};
  return Object.fromEntries(EXPORT_KINDS.map(kind => [kind, (data[kind] ?? []).map(upgradeEntry)]));
}

function inTurn(change) {
  _queued++;
  return _saves.run(change).finally(() => { _queued--; });
}

const savesWaiting = () => _queued > 1;

async function saveCustomContent(data) {
  await _saves.send(data);
  invalidateContentCaches();
}

function getEnabledCustomEntries(kind) {
  const data = getCustomContent();
  return (data[kind] ?? []).filter(entry => entry.enabled !== false);
}

function addCustomEntry(kind, entry) {
  return inTurn(async () => {
    const data = getCustomContent();
    data[kind] = [...(data[kind] ?? []), entry];
    await saveCustomContent(data);
    return entry;
  });
}

function updateCustomEntry(kind, id, updates) {
  return inTurn(async () => {
    const data = getCustomContent();
    const list = data[kind] ?? [];
    const idx = list.findIndex(entry => entry.id === id);
    if (idx === -1) return null;
    list[idx] = { ...list[idx], ...updates };
    await saveCustomContent(data);
    return list[idx];
  });
}

function deleteCustomEntry(kind, id) {
  return inTurn(async () => {
    const data = getCustomContent();
    data[kind] = (data[kind] ?? []).filter(entry => entry.id !== id);
    await saveCustomContent(data);
  });
}

async function setCustomEntryEnabled(kind, id, enabled) {
  return updateCustomEntry(kind, id, { enabled });
}

function exportCustomContent() {
  const data = getCustomContent();
  const payload = {};
  for (const kind of EXPORT_KINDS) payload[kind] = data[kind] ?? [];

  return {
    encounterForgeCustomContent: true,
    formatVersion: EXPORT_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    data: payload
  };
}

async function importCustomContent(payload) {
  if (!payload || typeof payload !== "object" || !payload.data || typeof payload.data !== "object") {
    throw new Error("Not a valid Encounter Forge custom content file.");
  }

  return inTurn(async () => {
    const data = getCustomContent();
    let imported = 0;

    for (const kind of EXPORT_KINDS) {
      const incoming = Array.isArray(payload.data[kind]) ? payload.data[kind] : [];
      if (!incoming.length) continue;

      const clones = incoming.map(entry => {
        const clone = foundry.utils.deepClone(entry);
        clone.id = foundry.utils.randomID();
        clone.enabled = clone.enabled ?? true;
        return clone;
      });

      data[kind] = [...(data[kind] ?? []), ...clones];
      imported += clones.length;
    }

    if (imported > 0) await saveCustomContent(data);
    return imported;
  });
}

export {
  registerCustomContentSetting,
  registerCacheInvalidator,
  invalidateContentCaches,
  savesWaiting,
  getCustomContent,
  saveCustomContent,
  getEnabledCustomEntries,
  addCustomEntry,
  updateCustomEntry,
  deleteCustomEntry,
  setCustomEntryEnabled,
  exportCustomContent,
  importCustomContent
};
