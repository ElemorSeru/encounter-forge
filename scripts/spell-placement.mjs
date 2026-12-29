import { spellAreaTarget } from "./spell-area.js";

const epsilon = 1e-8;
const plain = value => value && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const point = value => plain(value) && Object.keys(value).every(key => ["x", "y"].includes(key))
  && [value.x, value.y].every(number => Number.isFinite(number) && Math.abs(number) <= 100000);
const close = value => Math.abs(value) <= epsilon;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export function validateAreaLayout(layout) {
  if (!plain(layout) || Object.keys(layout).some(key => !["units", "sampling", "openSpace", "coneShape", "coneAngle", "creatures"].includes(key))
    || layout.units !== "ft" || layout.sampling !== "cell-centers" || layout.openSpace !== true
    || !["flat", "round"].includes(layout.coneShape) || !Number.isFinite(layout.coneAngle) || layout.coneAngle <= 0 || layout.coneAngle >= 180
    || !Array.isArray(layout.creatures) || !layout.creatures.length || layout.creatures.length > 20) throw new Error("Declare a clear, level area layout");
  const seen = new Set();
  for (const actor of layout.creatures) {
    if (!plain(actor) || Object.keys(actor).some(key => !["id", "x", "y", "width", "depth"].includes(key))
      || typeof actor.id !== "string" || !actor.id || seen.has(actor.id) || !point({ x: actor.x, y: actor.y })
      || [actor.width, actor.depth].some(size => size !== 2.5 && (!Number.isInteger(size) || size < 5 || size > 20 || size % 5))) throw new Error("Invalid area footprint");
    seen.add(actor.id);
  }
  for (let a = 0; a < layout.creatures.length; a++) for (let b = a + 1; b < layout.creatures.length; b++) {
    const left = layout.creatures[a], right = layout.creatures[b];
    if (Math.abs(left.x - right.x) < (left.width + right.width) / 2 - epsilon
      && Math.abs(left.y - right.y) < (left.depth + right.depth) / 2 - epsilon) throw new Error("Area footprints overlap");
  }
}

function local(template, value) {
  const angle = (template.direction || 0) * Math.PI / 180, x = value.x - template.origin.x, y = value.y - template.origin.y;
  return { x: x * Math.cos(angle) + y * Math.sin(angle), y: -x * Math.sin(angle) + y * Math.cos(angle) };
}

function contains(area, template, value, layout) {
  const p = local(template, value), origin = close(p.x) && close(p.y);
  if (origin && ["cone", "line", "cube"].includes(area.type)) return template.includeOrigin;
  if (["sphere", "cylinder"].includes(area.type)) return Math.hypot(p.x, p.y) <= area.size + epsilon;
  if (p.x < -epsilon || p.x > area.size + epsilon) return false;
  if (area.type === "cube") return p.y >= -template.faceOffset - epsilon && p.y <= area.size - template.faceOffset + epsilon;
  if (area.type === "line") return Math.abs(p.y) <= area.width / 2 + epsilon;
  return Math.abs(p.y) <= p.x * Math.tan(layout.coneAngle * Math.PI / 360) + epsilon
    && (layout.coneShape === "flat" || Math.hypot(p.x, p.y) <= area.size + epsilon);
}

function cells(actor) {
  const points = [];
  const width = Math.min(5, actor.width), depth = Math.min(5, actor.depth);
  for (let x = width / 2; x < actor.width; x += width) for (let y = depth / 2; y < actor.depth; y += depth) {
    points.push({ x: actor.x - actor.width / 2 + x, y: actor.y - actor.depth / 2 + y });
  }
  return points;
}

export function spellPlacementTargets(spell, casterId, layout, placements) {
  validateAreaLayout(layout);
  if (!spellAreaTarget(spell)) throw new Error("Spell has no reviewed area");
  const fb = spell.fallback, area = fb.area, caster = layout.creatures.find(actor => actor.id === casterId);
  const directed = ["cone", "cube", "line"].includes(area.type), count = area.count ?? 1;
  if (!caster || !Array.isArray(placements) || (area.contiguous ? placements.length < 2 || placements.length > count : placements.length !== count)) {
    throw new Error("Invalid spell placement count or caster");
  }
  const self = fb.range_units === "self", units = { ft: 1, mi: 5280 };
  const range = Number(fb.range) * units[fb.range_units || "ft"];
  if (!self && (!Number.isFinite(range) || range <= 0)) throw new Error("Unsupported area casting range");
  for (const template of placements) {
    const keys = ["origin", ...(directed ? ["direction", "includeOrigin"] : []), ...(area.type === "cube" ? ["faceOffset"] : [])];
    if (!plain(template) || Object.keys(template).some(key => !keys.includes(key)) || !point(template.origin)
      || (directed && (!Number.isFinite(template.direction) || template.direction < 0 || template.direction >= 360 || typeof template.includeOrigin !== "boolean"))
      || (area.type === "cube" && (!Number.isFinite(template.faceOffset) || template.faceOffset < 0 || template.faceOffset > area.size))) {
      throw new Error("Invalid spell template placement");
    }
    if (self ? Math.abs(template.origin.x - caster.x) > caster.width / 2 + epsilon
      || Math.abs(template.origin.y - caster.y) > caster.depth / 2 + epsilon : distance(caster, template.origin) > range + epsilon) {
      throw new Error("Spell origin is outside casting range");
    }
  }
  if (area.contiguous) {
    if (area.type !== "cube" || placements.some(row => !close(row.direction - placements[0].direction))) throw new Error("Declare a common cube orientation");
    const centers = placements.map(row => {
      const p = local(placements[0], row.origin);
      return { x: p.x + area.size / 2, y: p.y + area.size / 2 - row.faceOffset };
    });
    for (const [index, center] of centers.entries()) {
      if (centers.slice(0, index).some(other => distance(center, other) <= epsilon)) throw new Error("Storm cubes must be distinct");
      if (!centers.some((other, i) => i !== index && (close(Math.abs(center.x - other.x) - area.size)
        && Math.abs(center.y - other.y) < area.size - epsilon || close(Math.abs(center.y - other.y) - area.size)
        && Math.abs(center.x - other.x) < area.size - epsilon))) throw new Error("Each storm cube needs a shared face");
    }
  }
  if (area.count > 1 && !area.contiguous && placements.some((row, i) => placements.slice(0, i).some(other => distance(row.origin, other.origin) <= epsilon))) {
    throw new Error("Spell requires distinct area origins");
  }
  const templates = placements.map(template => ({ ...structuredClone(template), targetIds: layout.creatures.filter(actor => {
    if (self && actor.id === casterId && directed) return template.includeOrigin;
    return cells(actor).some(value => contains(area, template, value, layout));
  }).map(actor => actor.id) }));
  const reached = new Set(templates.flatMap(template => template.targetIds));
  return { targetIds: layout.creatures.filter(actor => reached.has(actor.id)).map(actor => actor.id), templates,
    assumptions: ["Clear, level battlefield with five-foot footprint cells and one center for Tiny footprints", "Casting range is measured from the caster's center",
      `Cones use ${layout.coneShape} ends and a ${layout.coneAngle}-degree angle`,
      ...(area.contiguous ? ["Storm placement uses at least two cubes with a common orientation and shared faces"] : []),
      "Elevation, cover, movement, partial-cell rulings and spell riders remain outside this placement model"] };
}
