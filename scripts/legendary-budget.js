export function budgetLegendary({ options, turns, rounds, before } = {}) {
  if (!Number.isInteger(turns) || turns < 0 || turns > 1000) throw new Error("Invalid legendary opportunity count");
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 20) throw new Error("Invalid legendary encounter duration");
  if (!Array.isArray(options)) throw new Error("Legendary options are required");
  for (const option of options) {
    if (!Number.isInteger(option.cost) || option.cost < 1 || !Number.isFinite(option.damage) || option.damage < 0
      || (option.once !== undefined && typeof option.once !== "boolean")
      || Object.keys(option).some(key => !["cost", "damage", "once"].includes(key))) throw new Error("Unsupported legendary option");
  }
  let probabilities, initiative;
  if (before === undefined) {
    probabilities = Array(turns + 1).fill(1 / (turns + 1));
    initiative = "uniform-position";
  } else if (Number.isInteger(before) && before >= 0 && before <= turns) {
    probabilities = Array.from({ length: turns + 1 }, (_row, index) => Number(index === before));
    initiative = "known-position";
  } else if (Array.isArray(before) && before.length === turns + 1 && before.every(value => Number.isFinite(value) && value >= 0)
    && Math.abs(before.reduce((sum, value) => sum + value, 0) - 1) < 1e-8) {
    const total = before.reduce((sum, value) => sum + value, 0);
    probabilities = before.map(value => value / total);
    initiative = "weighted-position";
  } else throw new Error("Invalid legendary initiative position or probabilities");

  const memo = new Map();
  const best = (count, uses, taken) => {
    if (!count || !uses) return 0;
    const key = `${count}|${uses}|${taken}`;
    if (memo.has(key)) return memo.get(key);
    let found = best(count - 1, uses, taken);
    options.forEach((option, index) => {
      if (option.cost > uses || (option.once && taken & (1 << index))) return;
      found = Math.max(found, option.damage + best(count - 1, uses - option.cost, option.once ? taken | (1 << index) : taken));
    });
    memo.set(key, found);
    return found;
  };
  const value = count => best(Math.min(count, 3), 3, 0);
  const interval = value(turns);
  const positions = probabilities.map((chance, count) => ({ before: count, chance,
    total: value(count) + (rounds - 1) * interval + value(turns - count) }));
  const admitted = positions.filter(row => row.chance > 0);
  const total = positions.reduce((sum, row) => sum + row.total * row.chance, 0);
  return { total, dpr: total / rounds, rounds, turns, initiative, positions,
    minimum: Math.min(...admitted.map(row => row.total)) / rounds,
    maximum: Math.max(...admitted.map(row => row.total)) / rounds,
    completeIntervalDamage: interval,
    openingDamage: positions.reduce((sum, row) => sum + value(row.before) * row.chance, 0),
    closingDamage: positions.reduce((sum, row) => sum + value(turns - row.before) * row.chance, 0) };
}
