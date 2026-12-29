export const VALID_DAMAGE_TYPES = new Set([
  "acid", "bludgeoning", "cold", "fire", "force", "lightning",
  "necrotic", "piercing", "poison", "psychic", "radiant", "slashing", "thunder"
]);

export function resolveFeatureDamage(trait, creature) {
  const damage = trait._resolvedDamage || trait.damage_fallback;
  if (!damage || trait.damage_type_source !== "primary-attack") return damage;
  const primary = (creature.actions || []).find(action => ["mwak", "rwak", "msak", "rsak"].includes(action.action_type));
  const type = (primary?._resolvedDamage || primary?.damage_fallback)?.[1];
  return [damage[0], VALID_DAMAGE_TYPES.has(type) ? type : damage[1]];
}

const _actionFiles = new Map();

export async function loadBaseActions() {
  const lang = (game.i18n?.lang ?? "en").split("-")[0].toLowerCase();
  const loads = ["melee", "ranged", "special"].map(cat => {
    const key = `${lang}:${cat}`;
    let pending = _actionFiles.get(key);
    if (!pending) {
      pending = loadJson(`actions/${cat}.json`);
      _actionFiles.set(key, pending);
      pending.catch(err => {
        _actionFiles.delete(key);
        console.error(`Encounter Forge | Could not load actions/${cat}.json:`, err);
      });
    }
    return pending.then(data => ({ data, ok: true }), () => ({ data: [], ok: false }));
  });
  const files = await Promise.all(loads);
  return { actions: files.flatMap(f => f.data), complete: files.every(f => f.ok) };
}

export async function loadJson(relPath) {
  const lang = (game.i18n?.lang ?? "en").split("-")[0].toLowerCase();
  if (lang !== "en") {
    try {
      const res = await fetch(`modules/encounter-forge/data/${lang}/${relPath}`);
      if (res.ok) return res.json();
    } catch { /* language folder is missing so fall through the code */ }
  }
  const res = await fetch(`modules/encounter-forge/data/en/${relPath}`);
  if (!res.ok) throw new Error(`Encounter Forge | Failed to load data/en/${relPath}`);
  return res.json();
}

const SAVE_GRACE = 30000;

export function saveQueue(write) {
  let last = Promise.resolve(), newest = null, sent = null, turn = 0, warned = false;

  function send(value) {
    const mine = ++turn, record = { value };
    newest = sent = record;
    return Promise.resolve().then(() => write(value)).then(() => {
      warned = false;
      if (mine === turn) newest = null;
      else if (sent) {
        newest = sent;
        run(() => newest && send(newest.value)).catch(error => console.error("Encounter Forge | Couldn't save again after a slow save:", error));
      }
    }, error => {
      if (newest === record) newest = null;
      if (sent === record) sent = null;
      throw error;
    });
  }

  function run(job) {
    const done = last.then(() => {
      let timer;
      const grace = new Promise(resolve => {
        timer = setTimeout(() => {
          if (!warned) ui.notifications.warn(game.i18n.localize("ENCOUNTERFORGE.Notify.StillSaving"));
          warned = true;
          resolve();
        }, SAVE_GRACE);
      });
      return Promise.race([job(), grace]).finally(() => clearTimeout(timer));
    });
    last = done.catch(() => {});
    return done;
  }

  return { run, send, unsaved: () => newest?.value };
}

// core replaces same id windows without closing the old ones
const windowQueue = new Map();
export function showWindow(id, create, reuse = () => true) {
  const run = async () => {
    const open = foundry.applications.instances.get(id);
    if (open?.rendered && reuse(open)) {
      if (open.minimized) await open.maximize();
      open.bringToFront();
      return open;
    }
    if (open) await open.close();
    const app = create();
    await app.render(true);
    return app;
  };
  const next = (windowQueue.get(id) ?? Promise.resolve()).then(run, run);
  windowQueue.set(id, next.catch(() => null));
  return next;
}

export function pinAutoHeight(app) {
  app.element.querySelector(".window-resize-handle")?.addEventListener("pointerdown", () => {
    if (app.position.height === "auto") app.setPosition({ height: app.element.offsetHeight });
  }, { capture: true });
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function plainText(html) {
  return String(html ?? "")
    .replace(/<\/?(br|p|div|li|ul|ol|tr|h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code) => {
      if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? match;
      return String.fromCodePoint(/^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1)));
    })
    .split("\n").map(line => line.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
}

export function windowOpener(id, create) {
  return class extends foundry.applications.api.ApplicationV2 {
    async render() {
      await showWindow(id, create);
      return this;
    }
  };
}
