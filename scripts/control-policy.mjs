import { conditionImmune, canAffect } from "./combat-conditions.mjs";
import { canCast } from "./combat-effects.mjs";

const supported = new Set(["blinded", "poisoned", "restrained", "stunned", "incapacitated"]);
const names = action => action.onHit?.conditions ?? action.conditions ?? (action.condition ? [action.condition] : []);
const has = (conditions, values) => values.some(value => conditions.has(value));
const disabled = conditions => has(conditions, ["stunned", "incapacitated"]);
const incoming = conditions => has(conditions, ["stunned", "blinded", "restrained"]);
const outgoing = conditions => has(conditions, ["poisoned", "blinded", "restrained"]);
const available = (actor, action) => action.ready !== false && (action.remaining ?? action.uses ?? Infinity) > 0
  && canCast(actor, action, []) && (!action.requiresSight || !actor.conditions.some(effect => effect.name === "blinded"))
  && Object.entries(action.consumption || (action.resource ? { [action.resource]: 1 } : {}))
    .every(([key, amount]) => actor.resources?.[key] >= amount);

export function controlPreference(source, actions, order, targets) {
  const origin = order.indexOf(source);
  const distance = actor => (order.indexOf(actor) - origin + order.length) % order.length || order.length;
  let useful = false;
  for (const [index, action] of actions.entries()) {
    const applied = names(action).filter(name => supported.has(name));
    if (!applied.length) continue;
    let helps = false;
    for (const target of targets(source, action)) {
      const before = new Set(target.conditions.map(effect => effect.name));
      const added = applied.filter(name => !before.has(name) && !conditionImmune(target, name));
      if (!added.length) continue;
      if (target.side === source.side) return -1;
      const after = new Set([...before, ...added]);
      const expiry = action.onHit?.expires || (action.duration ? "source-next-start" : "target-next-end");
      const ownTurn = expiry !== "target-next-start";
      const possible = target.actions.filter(row => available(target, row));
      if (ownTurn && !disabled(before) && (disabled(after) && possible.length
        || !outgoing(before) && outgoing(after) && possible.some(row => row.kind === "attack")
        || !before.has("blinded") && after.has("blinded") && possible.some(row => row.requiresSight))) helps = true;
      const improves = row => row.kind === "attack" && !incoming(before) && incoming(after) && !(row.advantage > 0)
        || row.kind === "save" && row.save === "dex" && !before.has("stunned") && !before.has("restrained") && after.has("restrained")
        || row.kind === "save" && ["str", "dex"].includes(row.save) && !before.has("stunned") && after.has("stunned");
      const followups = [...actions.slice(index + 1), ...(action.strikes > 1 ? [action] : [])];
      if (followups.some(row => improves(row) && canAffect(source, target, row)
        && (!row.targetIds || row.targetIds.includes(target.id)))) helps = true;
      for (const ally of order) {
        if (ally === source || ally.side !== source.side || ally.hp <= 0
          || disabled(new Set(ally.conditions.map(effect => effect.name)))) continue;
        if (expiry !== "source-next-start" && distance(ally) >= distance(target)) continue;
        if (ally.actions.some(row => ["action", "bonus"].includes(row.activation || "action") && available(ally, row)
          && improves(row) && canAffect(ally, target, row) && (!row.targetIds || row.targetIds.includes(target.id)))) helps = true;
      }
    }
    if (!helps && action.kind === "save" && action.damage === "0" && !action.damageParts) return -1;
    useful ||= helps;
  }
  return Number(useful);
}
