export function sampleEntries(entries, count = entries.length, weight = () => 1) {
  return entries.map(entry => ({ entry, weight: Number(weight(entry)) }))
    .filter(row => Number.isFinite(row.weight) && row.weight > 0)
    .map(row => ({ entry: row.entry, order: -Math.log(1 - Math.random()) / row.weight }))
    .sort((a, b) => a.order - b.order)
    .slice(0, Math.max(0, count))
    .map(row => row.entry);
}
