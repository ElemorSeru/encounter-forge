export function typeSizes(count, solo = false) {
  if (solo || count <= 3) return Array.from({ length: solo ? 1 : count }, () => 1);
  if (count <= 5) return count === 4 ? [3, 1] : [3, 2];
  const lead = count >= 10 ? 2 : 1, second = Math.round((count - lead) * 0.4);
  return [count - lead - second, second, lead];
}

export function stopsTurns(action) {
  return !!action.control || ["charmed", "stunned", "paralyzed", "incapacitated"].includes(action.effect?.condition);
}

export function encounterKits(count, solo, level) {
  const sizes = typeSizes(count, solo);
  if (solo) return [{ members: 1, signature: false, control: true, bonus: true, reaction: true }];
  const horde = count >= 6, few = count <= 2;
  return sizes.map((members, index) => {
    const lead = count <= 3 ? index === 0 : index === sizes.length - 1, bulk = count >= 4 && index === 0;
    const plain = horde && bulk ? "none" : undefined;
    return {
      members,
      signature: level >= 5 && (!(horde && bulk) || level >= 11),
      control: lead,
      bonus: (level >= 5 && few) || (level >= 8 && lead) || (level >= 11 && !bulk) || plain,
      reaction: (level >= 8 && (few || lead)) || plain,
      ...(plain && level < 11 ? { special: plain } : {})
    };
  });
}
