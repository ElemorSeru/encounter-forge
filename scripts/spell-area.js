export function spellAreaTarget(spell) {
  if (spell._fullClone || spell.fallback?.area === undefined) return null;
  const fb = spell.fallback, area = fb.area;
  if (fb.type !== "save" || !area || Object.getPrototypeOf(area) !== Object.prototype
    || Object.keys(area).some(key => !["type", "size", "width", "height", "count", "contiguous", "affects"].includes(key))
    || !["sphere", "cone", "cube", "cylinder", "line"].includes(area.type)
    || !Number.isFinite(area.size) || area.size <= 0
    || (area.count !== undefined && (!Number.isInteger(area.count) || area.count < 1 || area.count > 10))
    || (area.contiguous !== undefined && typeof area.contiguous !== "boolean")
    || (area.affects !== undefined && !["creature", "creatureOrObject"].includes(area.affects))) throw new Error("Invalid spell area");
  for (const [key, type] of [["width", "line"], ["height", "cylinder"]]) {
    if (area.type === type ? !Number.isFinite(area[key]) || area[key] <= 0 : area[key] !== undefined) throw new Error("Invalid spell area dimensions");
  }
  return {
    template: { type: area.type, size: String(area.size), width: String(area.width ?? ""), height: String(area.height ?? ""),
      count: String(area.count ?? 1), contiguous: area.contiguous ?? false, units: "ft" },
    affects: { count: "", type: area.affects || "creature", choice: false, special: "" }
  };
}
