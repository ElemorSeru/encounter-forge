export function budgetRoutines({ actions, routines, rounds }) {
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 20) throw new Error("Use a whole encounter horizon from 1 to 20 rounds");
  if (!Array.isArray(actions) || !Array.isArray(routines)) throw new Error("Actions and routines are required");
  const ids = new Map(), limited = [];
  for (const action of actions) {
    if (!action.id || ids.has(action.id)) throw new Error("Actions need unique IDs");
    if (Object.keys(action).some(key => !["id", "damage", "activation", "uses", "recharge"].includes(key))) throw new Error("Unsupported action field");
    if (!Number.isFinite(action.damage) || action.damage < 0) throw new Error("Damage must be a nonnegative expected value");
    if (!["action", "bonus"].includes(action.activation || "action")) throw new Error("Reaction triggers and legendary timing need separate routines");
    if (action.uses !== undefined && action.uses !== 1) throw new Error("This NPC budget supports one daily use per limited action");
    if (action.recharge !== undefined && (!Number.isFinite(action.recharge) || action.recharge <= 0 || action.recharge > 1)) throw new Error("Invalid recharge probability");
    if (action.uses && action.recharge) throw new Error("Daily and recharge limits cannot share one action");
    const entry = { ...action, bit: action.uses || action.recharge ? 1 << limited.length : 0 };
    if (entry.bit) limited.push(entry);
    ids.set(action.id, entry);
  }
  if (limited.length > 8) throw new Error("Routine state exceeds eight independent limited actions");
  const main = [[]];
  for (const routine of routines) {
    if (!Array.isArray(routine) || !routine.length || new Set(routine).size !== routine.length) throw new Error("A routine needs distinct action IDs");
    if (routine.some(id => !ids.has(id) || ids.get(id).activation === "bonus")) throw new Error("Main routines contain only known action activations");
    main.push(routine);
  }
  if (main.length > 65) throw new Error("Routine count exceeds the NPC budget limit");
  const bonus = [[], ...actions.filter(action => action.activation === "bonus").map(action => [action.id])];
  const choices = main.flatMap(first => bonus.map(second => {
    const selected = [...first, ...second];
    return { actions: selected, mask: selected.reduce((mask, id) => mask | ids.get(id).bit, 0),
      damage: selected.reduce((sum, id) => sum + ids.get(id).damage, 0) };
  }));
  const memo = new Map(), policy = new Map(), transitionCache = new Map();
  function transitions(mask) {
    if (transitionCache.has(mask)) return transitionCache.get(mask);
    let outcomes = [{ mask, chance: 1 }];
    for (const action of limited) {
      if (!action.recharge || mask & action.bit) continue;
      outcomes = outcomes.flatMap(outcome => [
        { mask: outcome.mask, chance: outcome.chance * (1 - action.recharge) },
        { mask: outcome.mask | action.bit, chance: outcome.chance * action.recharge }
      ]).filter(outcome => outcome.chance > 0);
    }
    transitionCache.set(mask, outcomes);
    return outcomes;
  }
  function solve(left, mask) {
    if (!left) return 0;
    const key = `${left}:${mask}`;
    if (memo.has(key)) return memo.get(key);
    let value = -1, chosen = [];
    for (const choice of choices) {
      if ((mask & choice.mask) !== choice.mask) continue;
      const after = mask & ~choice.mask;
      const future = left === 1 ? 0 : transitions(after).reduce((sum, outcome) => sum + outcome.chance * solve(left - 1, outcome.mask), 0);
      if (choice.damage + future > value + 1e-10) {
        value = choice.damage + future;
        chosen = choice.actions;
      }
    }
    memo.set(key, value);
    policy.set(key, chosen);
    return value;
  }
  const initial = (1 << limited.length) - 1;
  const total = solve(rounds, initial);
  let states = new Map([[initial, 1]]);
  const turns = [], uses = Object.fromEntries(actions.map(action => [action.id, 0]));
  for (let left = rounds; left > 0; left--) {
    let damage = 0;
    const next = new Map(), decisions = [];
    for (const [mask, chance] of states) {
      const chosen = policy.get(`${left}:${mask}`) || [];
      const consumed = chosen.reduce((value, id) => value | ids.get(id).bit, 0);
      for (const id of chosen) { uses[id] += chance; damage += chance * ids.get(id).damage; }
      decisions.push({ ready: limited.filter(action => mask & action.bit).map(action => action.id), chance, actions: chosen });
      if (left > 1) for (const outcome of transitions(mask & ~consumed)) next.set(outcome.mask, (next.get(outcome.mask) || 0) + chance * outcome.chance);
    }
    turns.push({ round: rounds - left + 1, damage, decisions });
    states = next;
  }
  return { total, dpr: total / rounds, uses, turns, states: memo.size,
    assumptions: ["All limited actions start ready", "Surviving targets and expected damage stay constant", "2024 innate spells spend no slots", "Declared bundles define the permitted main action"] };
}
