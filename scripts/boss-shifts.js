import { escapeHTML, effectChanges } from "./compat.js";

const MODULE_ID = "encounter-forge";
const STAGE_AT = { half: 0.5, quarter: 0.25 };
const TITLES = { half: "Card.Half", quarter: "Card.Quarter", lastStand: "Card.LastStand" };
const runs = new Map(), holding = new Set(), popping = new Set(), heard = new Set();

const label = key => game.i18n.localize(`ENCOUNTERFORGE.Shift.${key}`);
const format = (key, data) => game.i18n.format(`ENCOUNTERFORGE.Shift.${key}`, data);
const titleKey = key => key[0].toUpperCase() + key.slice(1);
const escaped = values => Object.fromEntries(Object.entries(values ?? {}).map(([key, value]) => [key, typeof value === "string" ? escapeHTML(value) : value]));
const describe = (key, opening, values, stage = "half") => {
  const data = escaped({ ...values, ...(values?.type ? { type: typeLabel(values.type) } : {}) });
  return [format(`${titleKey(key)}.${opening}`, data), ...SHIFTS[key].effects(values, stage).map(effect => format(`Effect.${effect}`, data))].join(" ");
};

const shiftEffect = (key, changes, combatId) => ({
  name: label(`${titleKey(key)}.Name`), img: SHIFTS[key].icon, ...effectChanges(changes), disabled: false, transfer: false,
  flags: { [MODULE_ID]: { shiftOf: combatId } }
});

// dnd5e through 5.0 counts legendary uses left and ater versions count spent
const legendaryField = legact => legact.spent === undefined ? "value" : "spent";
const speedKey = mode => `system.attributes.movement.${CONFIG.Actor?.dataModels?.npc?.schema?.getField?.("attributes.movement.speeds") ? "speeds." : ""}${mode}`;

async function recharge(actor) {
  const signature = actor.items.find(item => item.flags?.[MODULE_ID]?.bossRole === "signature"), undo = [];
  for (const activity of signature?.system.activities ?? []) {
    if (!activity.uses?.spent || !activity.uses.recovery?.some?.(recovery => recovery.period === "recharge")) continue;
    const path = `system.activities.${activity.id}.uses.spent`;
    undo.push({ id: signature.id, changes: { [path]: activity.uses.spent } });
    await signature.update({ [path]: 0 });
  }
  return undo;
}

function openSpaces(token, count, { width: across = 1, height: down = 1 } = {}) {
  const scene = token.parent, size = scene.grid.size, d = scene.dimensions ?? {};
  const bounds = { x: d.sceneX ?? 0, y: d.sceneY ?? 0, w: d.sceneWidth ?? scene.width, h: d.sceneHeight ?? scene.height };
  const { x, y, width = 1, height = 1 } = token._source;
  const taken = scene.tokens.map(other => ({ x: other._source.x, y: other._source.y, w: (other._source.width ?? 1) * size, h: (other._source.height ?? 1) * size }));
  const w = across * size, h = down * size;
  const open = (px, py) => px >= bounds.x && py >= bounds.y && px + w <= bounds.x + bounds.w && py + h <= bounds.y + bounds.h
    && !taken.some(t => px < t.x + t.w && px + w > t.x && py < t.y + t.h && py + h > t.y);
  const spots = [];
  for (let ring = 1; ring <= 4 && spots.length < count; ring++) {
    for (let gx = -ring - across + 1; gx < width + ring; gx++) for (let gy = -ring - down + 1; gy < height + ring; gy++) {
      const edge = gx === -ring - across + 1 || gy === -ring - down + 1 || gx === width + ring - 1 || gy === height + ring - 1;
      const px = x + gx * size, py = y + gy * size;
      if (!edge || spots.length >= count || !open(px, py)) continue;
      spots.push({ x: px, y: py });
      taken.push({ x: px, y: py, w, h });
    }
  }
  return spots;
}

function summoner(icon, arrival) {
  return {
    icon,
    effects: () => [arrival, "Minions"],
    async apply(actor, values, combatId) {
      const minion = game.actors.find(other => other.flags?.[MODULE_ID]?.summonOf === actor.id);
      const member = game.combats.get(combatId)?.combatants.find(c => c.actor?.uuid === actor.uuid), token = member?.token;
      if (!minion || !token?.parent) throw new Error("no minions or no token to place them by");
      const scene = token.parent, spots = openSpaces(token, values.count, minion.prototypeToken ?? {});
      const placed = { elevation: token._source.elevation ?? 0, ...(token._source.level !== undefined ? { level: token._source.level } : {}) };
      const data = await Promise.all(spots.map(async spot => (await minion.getTokenDocument({ ...spot, ...placed })).toObject()));
      const tokens = await scene.createEmbeddedDocuments("Token", data);
      const initiative = Number.isFinite(member.initiative) ? member.initiative : null;
      const combatants = await member.parent.createEmbeddedDocuments("Combatant", tokens.map((made, i) => ({ tokenId: made.id, sceneId: scene.id, actorId: minion.id,
        initiative: initiative === null ? null : initiative - (i + 1) / 100, flags: { [MODULE_ID]: { shiftOf: combatId } } })));
      return { combatants: { combat: combatId, ids: combatants.map(c => c.id) }, tokens: { scene: scene.id, ids: tokens.map(made => made.id) } };
    }
  };
}

const gridFeet = scene => Number(scene.grid.distance) || 5;
const typeLabel = type => {
  const config = CONFIG.DND5E?.damageTypes?.[type];
  return (config ? game.i18n.localize(config.label ?? config) : type).toLocaleLowerCase(game.i18n.lang);
};
const centerOf = token => {
  const size = token.parent.grid.size;
  return { x: token._source.x + (token._source.width ?? 1) * size / 2, y: token._source.y + (token._source.height ?? 1) * size / 2 };
};
function gapFeet(a, b) {
  const size = a.parent.grid.size, ca = centerOf(a), cb = centerOf(b);
  const dx = Math.max(0, Math.abs(ca.x - cb.x) - ((a._source.width ?? 1) + (b._source.width ?? 1)) * size / 2);
  const dy = Math.max(0, Math.abs(ca.y - cb.y) - ((a._source.height ?? 1) + (b._source.height ?? 1)) * size / 2);
  return Math.max(dx, dy) / size * gridFeet(a.parent);
}

const SHIFTS = {
  overdrive: {
    icon: "icons/svg/upgrade.svg",
    effects: values => ["Ac", values.attacks ? "Attack" : "Legendary"],
    async apply(actor, values, combatId) {
      const changes = [{ key: "system.attributes.ac.bonus", type: "add", value: -values.ac }];
      if (values.legendary) changes.push({ key: "system.resources.legact.max", type: "add", value: values.legendary });
      const [effect] = await actor.createEmbeddedDocuments("ActiveEffect", [shiftEffect("overdrive", changes, combatId)]);
      const undo = { effects: [effect.id] };
      const legact = actor.system.resources?.legact;
      if (values.legendary && legact && legendaryField(legact) === "value") {
        await actor.update({ "system.resources.legact.value": legact.value + values.legendary });
        undo.legendary = values.legendary;
      }
      return undo;
    }
  },
  molt: {
    icon: "icons/svg/regen.svg",
    effects: values => ["Temp", ...(values.signature ? ["Recharge"] : [])],
    async apply(actor, values) {
      const temp = actor.system.attributes.hp.temp ?? 0;
      await actor.update({ "system.attributes.hp.temp": Math.max(temp, values.temp) });
      return { actor: { "system.attributes.hp.temp": temp }, items: await recharge(actor) };
    }
  },
  wrath: {
    icon: "icons/svg/wing.svg",
    effects: values => [...(values.signature ? ["Recharge"] : []), ...(values.fly ? ["Fly"] : [])],
    async apply(actor, values, combatId) {
      const undo = { items: await recharge(actor) };
      if (values.fly) {
        const [effect] = await actor.createEmbeddedDocuments("ActiveEffect", [shiftEffect("wrath",
          [{ key: speedKey("fly"), type: "upgrade", value: values.fly }], combatId)]);
        undo.effects = [effect.id];
      }
      return undo;
    }
  },
  mindFracture: {
    icon: "icons/svg/daze.svg",
    again: true,
    effects: (values, stage) => [stage === "quarter" ? "FractureTwo" : values.leader ? "FractureLeader" : "Fracture"],
    async apply(actor, values, combatId, { stage } = {}) {
      const boss = actor.flags?.[MODULE_ID]?.boss, data = stage === "quarter" ? boss?.shiftItems?.two : boss?.shiftItems?.one;
      if (!data) throw new Error("Mind Fracture isn't on this sheet");
      const old = actor.items.filter(item => item.flags?.[MODULE_ID]?.bossFracture);
      const undo = { restoreItems: old.map(item => item.toObject()) };
      if (old.length) await actor.deleteEmbeddedDocuments("Item", old.map(item => item.id));
      const [made] = await actor.createEmbeddedDocuments("Item", [foundry.utils.mergeObject(foundry.utils.deepClone(data),
        { flags: { [MODULE_ID]: { shiftOf: combatId, bossFracture: true } } })]);
      undo.createdItems = [made.id];
      return undo;
    }
  },
  deadRise: summoner("icons/svg/bones.svg", "Rise"),
  rally: summoner("icons/svg/combat.svg", "Reinforce"),
  hellfire: {
    icon: "icons/svg/fire.svg",
    effects: () => ["Burn"],
    async apply(actor, values, combatId) {
      const token = game.combats.get(combatId)?.combatants.find(c => c.actor?.uuid === actor.uuid)?.token;
      if (!token?.parent) throw new Error("no token to burn the ground around");
      const scene = token.parent, center = centerOf(token);
      const radius = 10 / gridFeet(scene) * scene.grid.size + (token._source.width ?? 1) * scene.grid.size / 2;
      const [drawing] = await scene.createEmbeddedDocuments("Drawing", [{
        x: center.x - radius, y: center.y - radius, shape: { type: "e", width: 2 * radius, height: 2 * radius },
        fillType: CONST.DRAWING_FILL_TYPES.SOLID, fillColor: "#e2531b", fillAlpha: 0.28, strokeColor: "#ff9a3c", strokeWidth: 4, strokeAlpha: 0.9,
        ...(token._source.level !== undefined ? { level: token._source.level } : {}),
        flags: { [MODULE_ID]: { shiftOf: combatId, hazard: { tokenId: token.id, damage: values.damage, type: values.type } } }
      }]);
      return { drawings: { scene: scene.id, ids: [drawing.id] } };
    }
  },
  surge: {
    icon: "icons/svg/lightning.svg",
    effects: () => ["Aura"],
    async apply(actor, values, combatId) {
      const [effect] = await actor.createEmbeddedDocuments("ActiveEffect", [foundry.utils.mergeObject(shiftEffect("surge", [], combatId),
        { flags: { [MODULE_ID]: { hazard: { damage: values.damage, type: values.type } } } })]);
      return { effects: [effect.id] };
    }
  },
  mirrorSplit: {
    icon: "icons/svg/eye.svg",
    effects: () => ["Doubles"],
    async apply(actor, values, combatId) {
      const token = game.combats.get(combatId)?.combatants.find(c => c.actor?.uuid === actor.uuid)?.token;
      const base = actor.isToken ? token?.baseActor : actor;
      if (!token?.parent || !base) throw new Error("no token to split from");
      const spots = openSpaces(token, values.doubles, token._source);
      const data = await Promise.all(spots.map(async spot => foundry.utils.mergeObject((await base.getTokenDocument({ ...spot })).toObject(), {
        name: token.name, texture: { src: token._source.texture?.src }, width: token._source.width, height: token._source.height,
        elevation: token._source.elevation ?? 0, ...(token._source.level !== undefined ? { level: token._source.level } : {}), actorLink: false,
        delta: { system: { attributes: { hp: { value: 1, max: 1 } } } }, flags: { [MODULE_ID]: { double: { of: token.id, combatId } } }
      })));
      const doubles = await token.parent.createEmbeddedDocuments("Token", data);
      return { tokens: { scene: token.parent.id, ids: doubles.map(double => double.id) } };
    }
  },
  frenzy: {
    icon: "icons/svg/blood.svg",
    effects: () => ["Speed", "Attack"],
    async apply(actor, values, combatId) {
      const [effect] = await actor.createEmbeddedDocuments("ActiveEffect", [shiftEffect("frenzy", [{ key: speedKey("walk"), type: "add", value: values.speed }], combatId)]);
      return { effects: [effect.id] };
    }
  },
  lastStand: {
    icon: "icons/svg/skull.svg",
    effects: values => [...(values.signature ? ["Recharge"] : []), "Refill"],
    async apply(actor, values, combatId, { held = false } = {}) {
      const undo = { actor: { "system.attributes.hp.value": 0 } }, updates = held ? {} : { "system.attributes.hp.value": 1 };
      const legact = actor.system.resources?.legact;
      if (legact?.max) {
        const field = legendaryField(legact);
        undo.actor[`system.resources.legact.${field}`] = legact[field];
        updates[`system.resources.legact.${field}`] = field === "spent" ? 0 : legact.max;
      }
      if (Object.keys(updates).length) await actor.update(updates);
      undo.items = await recharge(actor);
      return undo;
    }
  }
};

const shiftOf = boss => boss?.shift?.key !== "lastStand" && SHIFTS[boss?.shift?.key] && Array.isArray(boss.shift.stages) ? boss.shift : null;

export function shiftSheet(shift) {
  if (!shiftOf({ shift })) return null;
  const again = shift.stages.includes("quarter") ? ` ${label(SHIFTS[shift.key].again ? `${titleKey(shift.key)}.Again` : "Again")}` : "";
  return {
    name: format("SheetName", { shift: label(`${titleKey(shift.key)}.Name`) }),
    description: `<p>${describe(shift.key, "Sheet", shift.values)}${again}</p>`,
    icon: SHIFTS[shift.key].icon
  };
}

export function lastStandSheet(signature) {
  return { name: label("LastStand.Name"), description: `<p>${describe("lastStand", "Sheet", { signature: signature ?? "" })}</p>`, icon: SHIFTS.lastStand.icon };
}

export function registerBossShifts() {
  game.settings.register(MODULE_ID, "bossAutomation", {
    name: "ENCOUNTERFORGE.Settings.BossAutomationName",
    hint: "ENCOUNTERFORGE.Settings.BossAutomationHint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      auto: "ENCOUNTERFORGE.Settings.BossAutomationAuto",
      cards: "ENCOUNTERFORGE.Settings.BossAutomationCards"
    },
    default: "auto"
  });
  Hooks.on("preUpdateActor", holdLastStand);
  Hooks.on("updateActor", watchHP);
  Hooks.on("updateActor", popDouble);
  Hooks.on("preCreateActiveEffect", spareDouble);
  Hooks.on("deleteCombat", endShifts);
  Hooks.on("updateCombat", endOfTurn);
  Hooks.on("dnd5e.renderChatMessage", bindCard);
  Hooks.on("updateChatMessage", heardCard);
  Hooks.on("userConnected", () => { for (const message of game.messages ?? []) heardCard(message); });
}

const automatic = () => game.settings.get(MODULE_ID, "bossAutomation") !== "cards";

function combatantOf(actor) {
  for (const combat of game.combats ?? []) {
    if (!combat.started) continue;
    const member = combat.combatants.find(c => c.actor?.uuid === actor.uuid);
    if (member) return member;
  }
  return null;
}

function holdLastStand(actor, changed, options) {
  const value = foundry.utils.getProperty(changed, "system.attributes.hp.value");
  if (!(value <= 0) || !actor?.flags?.[MODULE_ID]?.boss?.lastStand || !automatic() || !(actor.system?.attributes?.hp?.value > 0)) return;
  const member = combatantOf(actor);
  if (!member || member.flags?.[MODULE_ID]?.shifts?.lastStand || holding.has(member.uuid)) return;
  holding.add(member.uuid);
  foundry.utils.setProperty(changed, "system.attributes.hp.value", 1);
  foundry.utils.setProperty(options, "encounterForge.lastStand", true);
}

const doubleOf = actor => (actor?.isToken && actor.token?.flags?.[MODULE_ID]?.double ? actor.token : null);

function popDouble(actor, changed, options) {
  const token = doubleOf(actor);
  if (game.user !== game.users.activeGM || !token || popping.has(token.uuid)) return;
  const before = options?.dnd5e?.hp?.value, hp = actor.system?.attributes?.hp;
  if (!Number.isFinite(before) || !(hp?.value < before)) return;
  popping.add(token.uuid);
  token.delete()
    .catch(error => {
      if (token.parent?.tokens.has(token.id)) console.error("Encounter Forge | Couldn't remove a Mirror Split double:", error);
    })
    .finally(() => popping.delete(token.uuid));
}

// dnd5e adds its conditions after the double is gone
function spareDouble(effect) {
  const hp = doubleOf(effect?.parent) ? effect.parent.system?.attributes?.hp : null;
  if (hp?.value < (hp?.effectiveMax ?? hp?.max)) return false;
}

// dnd5e includes pre-update HP in every client's update options
function watchHP(actor, changed, options) {
  if (game.user !== game.users.activeGM || !foundry.utils.hasProperty(changed, "system.attributes.hp.value") || actor?.token?.flags?.[MODULE_ID]?.double) return;
  const boss = actor?.flags?.[MODULE_ID]?.boss, before = options?.dnd5e?.hp?.value, hp = actor.system?.attributes?.hp;
  const max = hp?.effectiveMax ?? hp?.max;
  if (!boss || !Number.isFinite(before) || !(max > 0) || hp.value >= before) return;
  const shift = shiftOf(boss), held = options.encounterForge?.lastStand === true;
  const stages = shift && hp.value > 0 ? shift.stages.filter(stage => before > max * STAGE_AT[stage] && hp.value <= max * STAGE_AT[stage]) : [];
  const stand = !!boss.lastStand && (held || hp.value <= 0);
  if (stages.length || stand) queue(actor.uuid, async () => {
    if (stages.length) await shiftAt(actor, boss, stages);
    if (stand) await lastStandAt(actor, boss, held);
  });
}

function queue(key, work) {
  const run = (runs.get(key) ?? Promise.resolve()).then(work)
    .catch(error => console.error("Encounter Forge | Solo Boss shift failed:", error));
  runs.set(key, run);
  run.finally(() => { if (runs.get(key) === run) runs.delete(key); });
  return run;
}

const newCard = (actor, member, stage, key, values) => ({ actorUuid: actor.uuid, combatId: member.parent.id, name: member.name || actor.name,
  stage, key, values, state: "waiting" });

async function postCard(actor, member, card) {
  const Message = CONFIG.ChatMessage.documentClass;
  await Message.create({
    content: cardHTML(card),
    whisper: Message.getWhisperRecipients("GM").map(user => user.id),
    speaker: Message.getSpeaker({ actor, token: member.token }),
    flags: { [MODULE_ID]: { shiftCard: card } }
  });
}

async function shiftAt(actor, boss, stages) {
  const member = combatantOf(actor);
  if (!member) return;
  for (const stage of stages) {
    if (member.flags?.[MODULE_ID]?.shifts?.[stage]) continue;
    await member.setFlag(MODULE_ID, `shifts.${stage}`, true);
    const card = newCard(actor, member, stage, boss.shift.key, boss.shift.values);
    if (automatic()) await applyCard(actor, card);
    await postCard(actor, member, card);
  }
}

async function lastStandAt(actor, boss, held) {
  const member = combatantOf(actor);
  if (!member) return;
  if (member.flags?.[MODULE_ID]?.shifts?.lastStand) {
    if (held) await actor.update({ "system.attributes.hp.value": 0 });
    return;
  }
  await member.setFlag(MODULE_ID, "shifts.lastStand", true);
  const card = newCard(actor, member, "lastStand", "lastStand", { signature: boss.lastStand.signature ?? "" });
  if (held || automatic()) await applyCard(actor, card, { held });
  await postCard(actor, member, card);
}

async function pendingShifts(actor) {
  const boss = actor.flags?.[MODULE_ID]?.boss, shift = shiftOf(boss), hp = actor.system.attributes.hp, max = hp.effectiveMax ?? hp.max;
  if (!shift || !(hp.value > 0)) return;
  const stages = shift.stages.filter(stage => hp.value <= max * STAGE_AT[stage]);
  if (stages.length) await shiftAt(actor, boss, stages);
}

async function applyCard(actor, card, options) {
  try {
    card.undo = await SHIFTS[card.key].apply(actor, card.values, card.combatId, { ...options, stage: card.stage });
    card.state = "applied";
  } catch (error) {
    console.error("Encounter Forge | Couldn't apply a Solo Boss shift:", error);
    ui.notifications.error(format("Failed", { shift: label(`${titleKey(card.key)}.Name`), name: card.name }));
  }
}

async function takeBack(actor, undo = {}) {
  const effects = (undo.effects ?? []).filter(id => actor.effects.has(id));
  if (effects.length) await actor.deleteEmbeddedDocuments("ActiveEffect", effects);
  for (const { id, changes } of undo.items ?? []) await actor.items.get(id)?.update(changes);
  const made = (undo.createdItems ?? []).filter(id => actor.items.has(id));
  if (made.length) await actor.deleteEmbeddedDocuments("Item", made);
  if (undo.restoreItems?.length) await actor.createEmbeddedDocuments("Item", undo.restoreItems, { keepId: true });
  const drawn = game.scenes.get(undo.drawings?.scene), burnt = (undo.drawings?.ids ?? []).filter(id => drawn?.drawings.has(id));
  if (burnt.length) await drawn.deleteEmbeddedDocuments("Drawing", burnt);
  const combat = game.combats.get(undo.combatants?.combat), scene = game.scenes.get(undo.tokens?.scene);
  const gone = (collection, ids) => (ids ?? []).filter(id => collection?.has(id));
  if (gone(combat?.combatants, undo.combatants?.ids).length) await combat.deleteEmbeddedDocuments("Combatant", gone(combat.combatants, undo.combatants.ids));
  if (gone(scene?.tokens, undo.tokens?.ids).length) await scene.deleteEmbeddedDocuments("Token", gone(scene.tokens, undo.tokens.ids));
  if (undo.actor) await actor.update(undo.actor);
  const legact = actor.system.resources?.legact;
  if (undo.legendary && legact && legendaryField(legact) === "value") {
    await actor.update({ "system.resources.legact.value": Math.max(0, Math.min(legact.max, legact.value - undo.legendary)) });
  }
}

const BUTTONS = { applied: "Undo", waiting: "Apply", undone: "Apply" };

function cardHTML(card) {
  const button = BUTTONS[card.state];
  return `<div class="ef-shift-card">
    <h3>${format(TITLES[card.stage], { name: escapeHTML(card.name) })}</h3>
    <p><strong>${label(`${titleKey(card.key)}.Name`)}.</strong> ${describe(card.key, "Card", card.values, card.stage)}</p>
    <p class="ef-shift-note">${label(`Card.${titleKey(card.state)}`)}</p>
    ${button ? `<div class="ef-shift-buttons"><button type="button" data-ef-shift="${button.toLowerCase()}">${label(`Button.${button}`)}</button></div>` : ""}
  </div>`;
}

function bindCard(message, html) {
  const flags = message.flags?.[MODULE_ID];
  if (!flags?.shiftCard && !flags?.hazardCard) return;
  for (const button of html.querySelectorAll("button[data-ef-shift]")) {
    if (!game.user.isGM) { button.remove(); continue; }
    button.addEventListener("click", () => {
      button.disabled = true;
      pressCard(message, button.dataset.efShift).finally(() => { button.disabled = false; });
    });
  }
}

function pressCard(message, choice) {
  if (game.user === game.users.activeGM) return queueCard(message, choice);
  return message.update({ [`flags.${MODULE_ID}.cardRequest`]: { choice, id: foundry.utils.randomID(), at: Date.now() } })
    .catch(error => console.error("Encounter Forge | Couldn't pass a card's button on to the active GM:", error));
}

function queueCard(message, choice, request) {
  const flags = message.flags[MODULE_ID];
  return queue((flags.shiftCard ?? flags.hazardCard).actorUuid, async () => {
    await (flags.shiftCard ? resolveCard : resolveHurt)(message, choice);
    if (request && message.flags[MODULE_ID]?.cardRequest?.id === request.id) await message.update({ [`flags.${MODULE_ID}.cardRequest`]: null });
  });
}

function heardCard(message, changed) {
  const flags = message.flags?.[MODULE_ID], request = flags?.cardRequest;
  if (!request || !(flags.shiftCard ?? flags.hazardCard) || game.user !== game.users.activeGM || heard.has(request.id)) return;
  const fresh = changed ? !!changed.flags?.[MODULE_ID]?.cardRequest : (Date.now() - request.at < 60000);
  if (!fresh) return;
  heard.add(request.id);
  queueCard(message, request.choice, request);
}

async function resolveCard(message, choice) {
  const card = foundry.utils.deepClone(message.flags[MODULE_ID].shiftCard);
  if (BUTTONS[card.state]?.toLowerCase() !== choice) return;
  const actor = await fromUuid(card.actorUuid).catch(() => null);
  if (!actor) return ui.notifications.warn(format("Gone", { name: card.name }));
  if (choice === "apply") {
    if (!game.combats.get(card.combatId)) return ui.notifications.warn(label("Ended"));
    await applyCard(actor, card);
    if (card.state !== "applied") return;
  } else {
    await takeBack(actor, card.undo);
    card.undo = null;
    card.state = "undone";
  }
  await message.update({ content: cardHTML(card), [`flags.${MODULE_ID}.shiftCard`]: card });
  if (choice === "apply" && card.key === "lastStand") await pendingShifts(actor);
}

async function endOfTurn(combat, changed) {
  if (game.user !== game.users.activeGM || !("turn" in changed || "round" in changed) || !combat.started) return;
  const ended = combat.combatants.get(combat.previous?.combatantId), token = ended?.token;
  if (!token?.actor || !token.parent || ended.isDefeated || (token.actor.type !== "character" && !(token.actor.system.attributes?.hp?.value > 0))) return;
  const hurts = [];
  for (const drawing of token.parent.drawings) {
    const hazard = drawing.flags?.[MODULE_ID]?.hazard;
    if (drawing.flags[MODULE_ID]?.shiftOf !== combat.id || !hazard || hazard.tokenId === token.id) continue;
    const size = token.parent.grid.size, center = centerOf(token), radius = drawing.shape.width / 2;
    const dx = Math.max(0, Math.abs(center.x - (drawing.x + radius)) - (token._source.width ?? 1) * size / 2);
    const dy = Math.max(0, Math.abs(center.y - (drawing.y + radius)) - (token._source.height ?? 1) * size / 2);
    if (Math.hypot(dx, dy) < radius) hurts.push({ key: "hellfire", source: combat.combatants.find(c => c.tokenId === hazard.tokenId)?.name ?? "", ...hazard });
  }
  for (const member of combat.combatants) {
    const auras = member.actor?.effects.filter(effect => effect.flags?.[MODULE_ID]?.shiftOf === combat.id && effect.flags[MODULE_ID].hazard) ?? [];
    if (!auras.length || member.token === token || !member.token || member.token.parent !== token.parent || gapFeet(token, member.token) > 5) continue;
    const { type } = auras[0].flags[MODULE_ID].hazard;
    hurts.push({ key: "surge", source: member.name, damage: auras.reduce((sum, aura) => sum + aura.flags[MODULE_ID].hazard.damage, 0), type });
  }
  for (const hurt of hurts) queue(token.actor, () => hazardCard(token, combat, hurt));
}

async function hazardCard(token, combat, hurt) {
  const card = { actorUuid: token.actor.uuid, combatId: combat.id, name: token.name, source: hurt.source, key: hurt.key, damage: hurt.damage, type: hurt.type, state: "waiting" };
  if (automatic()) await applyHurt(token.actor, card);
  const Message = CONFIG.ChatMessage.documentClass;
  await Message.create({
    content: hurtHTML(card),
    whisper: Message.getWhisperRecipients("GM").map(user => user.id),
    speaker: Message.getSpeaker({ token }),
    flags: { [MODULE_ID]: { hazardCard: card } }
  });
}

async function applyHurt(actor, card) {
  const hp = actor.system.attributes.hp, before = { value: hp.value, temp: hp.temp ?? 0 };
  try {
    await actor.applyDamage([{ value: card.damage, type: card.type }]);
    const after = actor.system.attributes.hp;
    card.undo = { value: before.value - after.value, temp: before.temp - (after.temp ?? 0) };
    card.state = "applied";
  } catch (error) {
    console.error("Encounter Forge | Couldn't apply burning ground or aura damage:", error);
  }
}

function hurtHTML(card) {
  const button = BUTTONS[card.state];
  return `<div class="ef-shift-card">
    <h3>${label(`${titleKey(card.key)}.Name`)}</h3>
    <p>${format(`Tick.${titleKey(card.key)}`, { name: escapeHTML(card.name), source: escapeHTML(card.source), damage: card.damage, type: escapeHTML(typeLabel(card.type)) })}</p>
    <p class="ef-shift-note">${label(`Card.${titleKey(card.state)}`)}</p>
    ${button ? `<div class="ef-shift-buttons"><button type="button" data-ef-shift="${button.toLowerCase()}">${label(`Button.${button}`)}</button></div>` : ""}
  </div>`;
}

async function resolveHurt(message, choice) {
  const card = foundry.utils.deepClone(message.flags[MODULE_ID].hazardCard);
  if (BUTTONS[card.state]?.toLowerCase() !== choice) return;
  const actor = await fromUuid(card.actorUuid).catch(() => null);
  if (!actor) return ui.notifications.warn(format("Gone", { name: card.name }));
  if (choice === "apply") {
    await applyHurt(actor, card);
    if (card.state !== "applied") return;
  } else {
    const hp = actor.system.attributes.hp;
    await actor.update({ "system.attributes.hp.value": Math.min(hp.max, hp.value + (card.undo?.value ?? 0)), "system.attributes.hp.temp": (hp.temp ?? 0) + (card.undo?.temp ?? 0) });
    card.undo = null;
    card.state = "undone";
  }
  await message.update({ content: hurtHTML(card), [`flags.${MODULE_ID}.hazardCard`]: card });
}

async function endShifts(combat) {
  if (game.user !== game.users.activeGM) return;
  for (const scene of game.scenes) {
    const burning = scene.drawings.filter(drawing => drawing.flags?.[MODULE_ID]?.shiftOf === combat.id).map(drawing => drawing.id);
    if (burning.length) await scene.deleteEmbeddedDocuments("Drawing", burning);
    const doubles = scene.tokens.filter(token => token.flags?.[MODULE_ID]?.double?.combatId === combat.id).map(token => token.id);
    if (doubles.length) await scene.deleteEmbeddedDocuments("Token", doubles);
  }
  for (const member of combat.combatants) {
    const actor = member.flags?.[MODULE_ID]?.shifts ? member.actor : null;
    if (!actor) continue;
    const effects = actor.effects.filter(effect => effect.flags?.[MODULE_ID]?.shiftOf === combat.id).map(effect => effect.id);
    if (effects.length) await actor.deleteEmbeddedDocuments("ActiveEffect", effects);
    const items = actor.items.filter(item => item.flags?.[MODULE_ID]?.shiftOf === combat.id).map(item => item.id);
    if (items.length) await actor.deleteEmbeddedDocuments("Item", items);
    const legact = actor.system.resources?.legact;
    if (legact && legendaryField(legact) === "value" && legact.value > legact.max) await actor.update({ "system.resources.legact.value": legact.max });
  }
  for (const message of game.messages ?? []) {
    const card = message.flags?.[MODULE_ID]?.shiftCard;
    if (card?.combatId !== combat.id || card.state === "ended") continue;
    const ended = { ...card, state: "ended", undo: null };
    await message.update({ content: cardHTML(ended), [`flags.${MODULE_ID}.shiftCard`]: ended });
  }
}
