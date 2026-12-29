import { spellAreaTarget } from "./spell-area.js";
import { spellPlacementTargets, validateAreaLayout } from "./spell-placement.mjs";

const sizes = { tiny: 2.5, sm: 5, med: 5, lg: 10, huge: 15, grg: 20 };
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const plain = value => value && Object.getPrototypeOf(value) === Object.prototype;

export function areaFormation(creatures, partyIds, declaration) {
  if (!plain(declaration) || Object.keys(declaration).some(key => !["spacing", "footprints", "coneShape", "coneAngle"].includes(key))
    || !["compact", "dispersed"].includes(declaration.spacing) || !plain(declaration.footprints)
    || !Array.isArray(partyIds) || !partyIds.length || partyIds.length > 10 || !Array.isArray(creatures) || !creatures.length || creatures.length > 10
    || Object.keys(declaration.footprints).length !== partyIds.length || partyIds.some(id => !Object.hasOwn(declaration.footprints, id))) {
    throw new Error("Declare formation spacing and every character footprint");
  }
  const party = partyIds.map(id => {
    const footprint = declaration.footprints[id];
    if (!plain(footprint) || Object.keys(footprint).some(key => !["width", "depth"].includes(key))) throw new Error("Invalid character footprint");
    return { id, ...footprint };
  });
  const enemies = creatures.map((creature, index) => {
    const size = creature.stats?.size ?? "med";
    if (!Object.hasOwn(sizes, size)) throw new Error("Unsupported generated creature size");
    return { id: `npc-${index}`, width: sizes[size], depth: sizes[size] };
  });
  const gap = declaration.spacing === "compact" ? 0 : 15;
  const width = Math.max(...[...party, ...enemies].map(row => row.width)), depth = Math.max(...[...party, ...enemies].map(row => row.depth));
  const arrange = (rows, side) => rows.map((row, index) => {
    const ranks = Math.min(3, rows.length);
    return { ...row, x: side * (2.5 + row.width / 2 + Math.floor(index / ranks) * (width + gap)),
      y: (index % ranks - (ranks - 1) / 2) * (depth + gap) };
  });
  const layout = { units: "ft", sampling: "cell-centers", openSpace: true, coneShape: declaration.coneShape,
    coneAngle: declaration.coneAngle, creatures: [...arrange(party, -1), ...arrange(enemies, 1)] };
  validateAreaLayout(layout);
  return layout;
}

function* combinations(points, count, start = 0, prefix = []) {
  if (!count) { yield prefix; return; }
  for (let index = start; index <= points.length - count; index++) yield* combinations(points, count - 1, index + 1, [...prefix, points[index]]);
}

function* placements(spell, caster, opponents, layout) {
  const { area } = spell.fallback, size = area.size, count = area.count || 1;
  const centers = opponents.map(({ x, y }) => ({ x, y })), anchors = [...centers];
  anchors.push({ x: centers.reduce((sum, row) => sum + row.x, 0) / centers.length,
    y: centers.reduce((sum, row) => sum + row.y, 0) / centers.length });
  for (let a = 0; a < centers.length; a++) for (let b = a + 1; b < centers.length; b++) {
    anchors.push({ x: (centers[a].x + centers[b].x) / 2, y: (centers[a].y + centers[b].y) / 2 });
  }
  if (area.contiguous) {
    for (let start = 0; start < centers.length; start++) for (const [dx, dy] of [[size, 0], [-size, 0], [0, size], [0, -size]]) {
      let cubes = [];
      for (let offset = 0; offset < centers.length && cubes.length < count; offset++) {
        const center = centers[(start + offset) % centers.length], origin = { x: center.x - size / 2, y: center.y - size / 2 };
        const pair = [origin, { x: origin.x + dx, y: origin.y + dy }].map(point => ({ origin: point, direction: 0, faceOffset: 0, includeOrigin: false }));
        const merged = [...cubes];
        for (const cube of pair) if (!merged.some(row => distance(row.origin, cube.origin) < 1e-8)) merged.push(cube);
        if (merged.length > count) continue;
        cubes = merged;
        yield structuredClone(cubes);
      }
    }
  } else if (count > 1) {
    for (const group of combinations(centers, Math.min(count, centers.length))) for (const shift of [0, -size * 0.75]) {
      const origins = group.map(row => ({ x: row.x + shift, y: row.y }));
      for (let extra = 1; origins.length < count; extra++) {
        const point = { x: origins[0].x - extra, y: origins[0].y };
        if (!origins.some(row => distance(row, point) < 1e-8)) origins.push(point);
      }
      yield origins.map(origin => ({ origin }));
    }
  } else if (spell.fallback.range_units === "self") {
    for (const anchor of anchors) for (const turn of area.type === "cone" ? [0, -layout.coneAngle / 4, layout.coneAngle / 4] : [0]) {
      const angle = Math.atan2(anchor.y - caster.y, anchor.x - caster.x) + turn * Math.PI / 180;
      const direction = ((angle * 180 / Math.PI) % 360 + 360) % 360;
      const dx = Math.cos(angle), dy = Math.sin(angle), edge = Math.min(Math.abs(caster.width / (2 * dx)), Math.abs(caster.depth / (2 * dy)));
      for (const extent of [0, edge]) for (const faceOffset of area.type === "cube" ? [0, size / 2, size] : [null]) {
        yield [{ origin: { x: caster.x + dx * extent, y: caster.y + dy * extent }, direction, includeOrigin: false,
          ...(faceOffset !== null ? { faceOffset } : {}) }];
      }
    }
  } else {
    const range = spell.fallback.range * (spell.fallback.range_units === "mi" ? 5280 : 1);
    for (const anchor of anchors) for (const [dx, dy] of [[0, 0], [-size * 0.75, 0], [0, size * 0.75], [0, -size * 0.75], [size * 0.75, 0]]) {
      let origin = { x: anchor.x + dx, y: anchor.y + dy };
      const length = distance(origin, caster);
      if (length > range) origin = { x: caster.x + (origin.x - caster.x) * range / length, y: caster.y + (origin.y - caster.y) * range / length };
      yield [{ origin }];
    }
  }
}

export function formationPlacements(creatures, partyIds, layout) {
  validateAreaLayout(layout);
  if (layout.creatures.length !== creatures.length + partyIds.length
    || [...partyIds, ...creatures.map((_, index) => `npc-${index}`)].some(id => !layout.creatures.some(row => row.id === id))) {
    throw new Error("Formation must include the whole encounter");
  }
  const casts = {}, empty = {}, searches = [];
  for (const [index, creature] of creatures.entries()) {
    const id = `npc-${index}`, caster = layout.creatures.find(row => row.id === id);
    const opponents = layout.creatures.filter(row => partyIds.includes(row.id));
    for (const spell of [...(creature.spellInfo?.cantrips || []), ...(creature.spellInfo?.leveled || [])]) {
      if (!spellAreaTarget(spell)) continue;
      const choices = new Map(), range = spell.fallback.range * (spell.fallback.range_units === "mi" ? 5280 : 1);
      let examined = 0;
      for (const templates of placements(spell, caster, opponents, layout)) {
        if (examined === 256) break;
        examined++;
        if (spell.fallback.range_units !== "self" && templates.some(row => distance(caster, row.origin) > range + 1e-8)) continue;
        const result = spellPlacementTargets(spell, id, layout, templates), key = JSON.stringify([...result.targetIds].sort());
        const hostile = result.targetIds.filter(target => partyIds.includes(target)).length, friendly = result.targetIds.length - hostile;
        if (!hostile || choices.has(key)) continue;
        choices.set(key, { templates, hostile, friendly });
      }
      const selected = [...choices.values()].sort((a, b) => b.hostile - b.friendly - (a.hostile - a.friendly) || a.friendly - b.friendly).slice(0, 32);
      if (selected.length) (casts[id] ??= {})[spell.name] = { choices: selected.map(row => row.templates) };
      else (empty[id] ??= {})[spell.name] = [];
      searches.push({ caster: id, spell: spell.name, examined, distinct: choices.size, retained: selected.length });
    }
  }
  return { spellPlacements: { layout: structuredClone(layout), casts }, spellTargets: empty, searches };
}

export function formationContext(creatures, partyIds, context) {
  if (context?.areaFormation === undefined) return context;
  if (context.spellPlacements !== undefined || context.spellTargets !== undefined) throw new Error("Choose a formation or explicit spell placements");
  const { areaFormation: declaration, ...rest } = context;
  const layout = areaFormation(creatures, partyIds, declaration), result = formationPlacements(creatures, partyIds, layout);
  return { ...rest, spellPlacements: result.spellPlacements, spellTargets: result.spellTargets,
    areaModel: { version: 1, spacing: declaration.spacing, searches: result.searches },
    areaAssumptions: [`Assumed ${declaration.spacing} opposing formations, with up to three rows and a five-foot gap between the front edges`,
      "Character token footprints and generated creature sizes on a clear, level five-foot grid",
      "At most 256 candidate placements and 32 distinct recipient choices per spell, not an exhaustive placement search",
      "NPC spell areas use stationary footprints. Character area counts and other access rules retain their separate declarations"] };
}
