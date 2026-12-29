export function random(seed) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

// Blackman and Vigna's xoshiro128** seeded with SplitMix64.
export function combatRandom(seed) {
  let state = BigInt(seed >>> 0 || 1);
  const next = () => {
    state = BigInt.asUintN(64, state + 0x9e3779b97f4a7c15n);
    let value = BigInt.asUintN(64, (state ^ (state >> 30n)) * 0xbf58476d1ce4e5b9n);
    value = BigInt.asUintN(64, (value ^ (value >> 27n)) * 0x94d049bb133111ebn);
    return value ^ (value >> 31n);
  };
  const first = next(), second = next();
  const words = new Uint32Array([Number(first & 0xffffffffn), Number(first >> 32n), Number(second & 0xffffffffn), Number(second >> 32n)]);
  return () => {
    const product = Math.imul(words[1], 5);
    const value = Math.imul((product << 7) | (product >>> 25), 9) >>> 0;
    const shifted = words[1] << 9;
    words[2] ^= words[0]; words[3] ^= words[1]; words[1] ^= words[2]; words[0] ^= words[3];
    words[2] ^= shifted; words[3] = (words[3] << 11) | (words[3] >>> 21);
    return value / 4294967296;
  };
}

export function parseDamage(formula) {
  const text = String(formula).replace(/\s+/g, "");
  if (!/^[+-]?(?:\d+d\d+|\d+)(?:[+-](?:\d+d\d+|\d+))*$/i.test(text)) throw new Error(`Unsupported damage formula: ${formula}`);
  const dice = [];
  let flat = 0;
  for (const [, sign, count, sides, number] of text.matchAll(/([+-]?)(?:(\d+)d(\d+)|(\d+))/gi)) {
    const direction = sign === "-" ? -1 : 1;
    if (sides) {
      if (direction < 0) throw new Error("Unsupported subtractive dice");
      if (+count > 100 || +sides < 1 || +sides > 100) throw new Error("Damage dice exceed research limits");
      for (let i = 0; i < +count; i++) dice.push({ sides: +sides, sign: direction });
    } else flat += direction * +number;
  }
  return { dice, flat };
}

export function distribution(formula, critical = false) {
  const { dice, flat } = parseDamage(formula);
  let values = new Map([[flat, 1]]);
  for (const die of critical ? [...dice, ...dice] : dice) {
    const next = new Map();
    for (const [sum, chance] of values) for (let face = 1; face <= die.sides; face++) {
      const value = sum + die.sign * face;
      next.set(value, (next.get(value) || 0) + chance / die.sides);
    }
    values = next;
  }
  return [...values].map(([value, chance]) => ({ value: Math.max(0, value), chance }));
}

export function averageDamage(formula, { critical = false, half = false, resistance = false } = {}) {
  return distribution(formula, critical).reduce((sum, outcome) => {
    let damage = half ? Math.floor(outcome.value / 2) : outcome.value;
    if (resistance) damage = Math.floor(damage / 2);
    return sum + damage * outcome.chance;
  }, 0);
}

export function attackOdds(bonus, ac, advantage = 0, critical = 20) {
  if (![bonus, ac, advantage, critical].every(Number.isFinite)) throw new Error("Invalid attack inputs");
  if (![-1, 0, 1].includes(advantage) || !Number.isInteger(critical) || critical < 2 || critical > 20) throw new Error("Unsupported attack rule");
  let hit = 0, crit = 0;
  const count = advantage ? 400 : 20;
  for (let a = 1; a <= 20; a++) for (let b = 1; b <= (advantage ? 20 : 1); b++) {
    const roll = advantage > 0 ? Math.max(a, b) : advantage < 0 ? Math.min(a, b) : a;
    if (roll !== 1 && (roll + bonus >= ac || roll >= critical)) hit++;
    if (roll !== 1 && roll >= critical) crit++;
  }
  return { hit: hit / count, critical: crit / count };
}

export function saveFailure(dc, bonus, advantage = 0) {
  if (![dc, bonus].every(Number.isFinite) || ![-1, 0, 1].includes(advantage)) throw new Error("Invalid saving throw inputs");
  let failed = 0;
  const count = advantage ? 400 : 20;
  for (let a = 1; a <= 20; a++) for (let b = 1; b <= (advantage ? 20 : 1); b++) {
    const roll = advantage > 0 ? Math.max(a, b) : advantage < 0 ? Math.min(a, b) : a;
    if (roll + bonus < dc) failed++;
  }
  return failed / count;
}

export function expectedAttack(formula, bonus, ac, advantage = 0, options = {}) {
  const odds = attackOdds(bonus, ac, advantage, options.critical || 20);
  return (odds.hit - odds.critical) * averageDamage(formula, { ...options, critical: false })
    + odds.critical * averageDamage(formula, { ...options, critical: true });
}

export function expectedSave(formula, dc, bonus, onSave = "none", advantage = 0) {
  const failure = saveFailure(dc, bonus, advantage);
  const success = onSave === "half" ? averageDamage(formula, { half: true }) : onSave === "full" ? averageDamage(formula) : 0;
  if (!["none", "half", "full"].includes(onSave)) throw new Error(`Unknown save outcome: ${onSave}`);
  return failure * averageDamage(formula) + (1 - failure) * success;
}

export function multiplyDamage(formula, times) {
  const { dice, flat } = parseDamage(formula), counts = new Map();
  for (const die of dice) counts.set(die.sides, (counts.get(die.sides) || 0) + 1);
  return [...[...counts].map(([sides, count]) => `${count * times}d${sides}`), String(flat * times)].join("+").replace(/\+-/g, "-");
}

export function rollDamage(formula, rng, { critical = false, half = false, resistance = false, maximize = false } = {}) {
  const { dice, flat } = parseDamage(formula);
  let total = flat;
  for (const die of critical ? [...dice, ...dice] : dice) total += die.sign * (maximize ? die.sides : 1 + Math.floor(rng() * die.sides));
  total = Math.max(0, total);
  if (half) total = Math.floor(total / 2);
  if (resistance) total = Math.floor(total / 2);
  return total;
}

export function rollOutcome(outcomes, rng) {
  const selected = rng();
  let total = 0;
  for (const row of outcomes) { total += row.chance; if (selected < total) return row.value; }
  return outcomes.at(-1).value;
}

export function rollD20(rng, advantage = 0, reroll, { rerollOne = false, minimum = 1, maximum = 20 } = {}) {
  const dice = [1 + Math.floor(rng() * 20)];
  if (advantage) dice.push(1 + Math.floor(rng() * 20));
  const lucky = rerollOne ? dice.indexOf(1) : -1;
  if (lucky >= 0) dice[lucky] = 1 + Math.floor(rng() * 20);
  const result = () => Math.min(maximum, Math.max(minimum, advantage < 0 ? Math.min(...dice) : Math.max(...dice)));
  const index = reroll?.([...dice], result());
  if (index !== undefined && index !== null) {
    if (!Number.isInteger(index) || index < 0 || index >= dice.length) throw new Error("Invalid reroll die");
    dice[index] = 1 + Math.floor(rng() * 20);
  }
  return result();
}

export function wilson(successes, trials, z = 1.96) {
  if (!Number.isInteger(trials) || !Number.isInteger(successes) || trials < 1 || successes < 0 || successes > trials) throw new Error("Invalid binomial sample");
  const p = successes / trials, z2 = z * z;
  const center = (p + z2 / (2 * trials)) / (1 + z2 / trials);
  const margin = z * Math.sqrt(p * (1 - p) / trials + z2 / (4 * trials * trials)) / (1 + z2 / trials);
  return { lower: Math.max(0, center - margin), upper: Math.min(1, center + margin), confidence: 0.95 };
}
