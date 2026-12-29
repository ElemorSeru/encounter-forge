function combine(left, right, operation) {
  const values = new Map();
  for (const [a, p] of left) for (const [b, q] of right) {
    const value = operation(a, b);
    if (!Number.isFinite(value) || Math.abs(value) > 100000) throw new Error("Save formula exceeds numeric limits");
    values.set(value, (values.get(value) || 0) + p * q);
    if (values.size > 2048) throw new Error("Save formula has too many outcomes");
  }
  return values;
}

function bonusDistribution(formula) {
  const text = String(formula).replace(/\s+/g, "");
  if (!text || text.length > 256) throw new Error("Unsupported save formula length");
  const tokens = text.match(/\d+d\d+|\d+(?:\.\d+)?|[a-z]+|[()+*/-]/gi) || [];
  if (tokens.join("") !== text || tokens.length > 100) throw new Error("Unsupported save formula");
  let index = 0, dice = 0;
  const scalar = value => new Map([[value, 1]]);
  const atom = () => {
    const token = tokens[index++];
    if (token === "+" || token === "-") return combine(scalar(token === "-" ? -1 : 1), atom(), (a, b) => a * b);
    if (token === "(") {
      const value = expression();
      if (tokens[index++] !== ")") throw new Error("Unclosed save formula group");
      return value;
    }
    if (["floor", "ceil", "abs"].includes(token)) {
      if (tokens[index++] !== "(") throw new Error("Missing save function argument");
      const value = expression();
      if (tokens[index++] !== ")") throw new Error("Unclosed save function");
      return combine(value, scalar(0), a => Math[token](a));
    }
    const match = /^(\d+)d(\d+)$/i.exec(token || "");
    if (match) {
      const count = Number(match[1]), sides = Number(match[2]);
      dice += count;
      if (!count || dice > 20 || sides < 1 || sides > 100) throw new Error("Save bonus dice exceed supported limits");
      let values = scalar(0);
      const die = new Map(Array.from({ length: sides }, (_, i) => [i + 1, 1 / sides]));
      for (let i = 0; i < count; i++) values = combine(values, die, (a, b) => a + b);
      return values;
    }
    if (!/^\d+(?:\.\d+)?$/.test(token || "")) throw new Error("Unsupported save term");
    return scalar(Number(token));
  };
  const product = () => {
    let values = atom();
    while (["*", "/"].includes(tokens[index])) {
      const operator = tokens[index++], right = atom();
      values = combine(values, right, (a, b) => operator === "*" ? a * b : a / b);
    }
    return values;
  };
  const expression = () => {
    let values = product();
    while (["+", "-"].includes(tokens[index])) {
      const operator = tokens[index++], right = product();
      values = combine(values, right, (a, b) => operator === "+" ? a + b : a - b);
    }
    return values;
  };
  const values = expression();
  if (index !== tokens.length) throw new Error("Unconsumed save terms");
  return values;
}

export function saveBonusDistribution(formula) {
  return [...bonusDistribution(formula)].sort(([a], [b]) => a - b).map(([value, chance]) => ({ value, chance }));
}

export function saveDistribution(formula, rules = {}) {
  return saveRollDistribution(bonusDistribution(formula), rules);
}

export function preparedSaveDistribution(profile) {
  if (!profile || Object.getPrototypeOf(profile) !== Object.prototype
    || Object.keys(profile).some(key => !["bonus", "advantage", "rerollOne", "minimum", "maximum"].includes(key))) throw new Error("Invalid prepared save profile");
  saveFailureFromDistribution(0, profile.bonus);
  return saveRollDistribution(new Map(profile.bonus.map(row => [row.value, row.chance])), profile);
}

function saveRollDistribution(bonus, { advantage = 0, rerollOne = false, minimum = 1, maximum = 20 } = {}) {
  if (![-1, 0, 1].includes(advantage) || typeof rerollOne !== "boolean" || !Number.isInteger(minimum)
    || !Number.isInteger(maximum) || minimum < 1 || maximum > 20 || minimum > maximum) throw new Error("Unsupported saving throw rules");
  const selected = new Map();
  const add = (a, b, chance) => {
    const value = advantage ? (advantage > 0 ? Math.max(a, b) : Math.min(a, b)) : a;
    selected.set(value, (selected.get(value) || 0) + chance);
  };
  for (let a = 1; a <= 20; a++) for (let b = advantage ? 1 : 0; b <= (advantage ? 20 : 0); b++) {
    const chance = 1 / (advantage ? 400 : 20);
    if (rerollOne && (a === 1 || b === 1)) {
      for (let retry = 1; retry <= 20; retry++) add(a === 1 ? retry : a, a === 1 ? b : retry, chance / 20);
    } else add(a, b, chance);
  }
  const bounded = combine(selected, new Map([[0, 1]]), a => Math.min(maximum, Math.max(minimum, a)));
  return [...combine(bounded, bonus, (a, b) => a + b)].sort(([a], [b]) => a - b)
    .map(([value, chance]) => ({ value, chance }));
}

export function saveFailureFromDistribution(dc, outcomes) {
  if (!Number.isFinite(dc) || !Array.isArray(outcomes) || !outcomes.length || outcomes.length > 2048) throw new Error("Invalid saving throw distribution");
  let mass = 0, failure = 0;
  const seen = new Set();
  for (const row of outcomes) {
    if (!Number.isFinite(row.value) || !Number.isFinite(row.chance) || row.chance <= 0 || row.chance > 1 + 1e-12
      || seen.has(row.value)) throw new Error("Invalid saving throw outcome");
    seen.add(row.value); mass += row.chance;
    if (row.value < dc) failure += row.chance;
  }
  if (Math.abs(mass - 1) > 1e-8) throw new Error("Saving throw probabilities don't sum to one");
  return Math.max(0, Math.min(1, failure));
}
