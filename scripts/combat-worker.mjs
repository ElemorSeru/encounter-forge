import { sampleCombats } from "./combat-trials.mjs";

globalThis.onmessage = async event => {
  const { id, kind, party, enemies, options } = event.data;
  try {
    if (kind === "ready") { globalThis.postMessage({ id, result: true }); return; }
    if (kind !== undefined) throw new Error("Unknown combat work request");
    const progress = (completed, total) => globalThis.postMessage({ id, completed, total });
    const result = sampleCombats(party, enemies, options, progress);
    globalThis.postMessage({ id, result });
  } catch (error) { globalThis.postMessage({ id, error: error.message }); }
};
