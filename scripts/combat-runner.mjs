export function createCombatRunner() {
  let worker = null, pending = null, nextId = 0, closed = false;
  const stop = () => { worker?.terminate(); worker = null; };
  function finish(error, result) {
    if (!pending) return;
    const job = pending;
    pending = null;
    clearTimeout(job.timer);
    job.signal?.removeEventListener("abort", job.abort);
    if (error) { stop(); job.reject(error); }
    else job.resolve(result);
  }
  const abortError = () => new DOMException("Combat trials canceled", "AbortError");
  function run(request, { signal, onProgress, timeout = 60000 } = {}) {
    if (closed) return Promise.reject(new Error("Combat runner is closed"));
    if (pending) return Promise.reject(new Error("Combat trials are already running"));
    if (signal?.aborted) return Promise.reject(abortError());
    if (!Number.isInteger(timeout) || timeout < 1 || timeout > 300000) return Promise.reject(new Error("Invalid combat timeout"));
    return new Promise((resolve, reject) => {
      const id = ++nextId, abort = () => finish(abortError());
      pending = { id, resolve, reject, signal, abort, timer: setTimeout(() => finish(new Error("Combat trials timed out")), timeout) };
      signal?.addEventListener("abort", abort, { once: true });
      try {
        if (!worker) {
          worker = new Worker(new URL("./combat-worker.mjs", import.meta.url), { type: "module" });
          const source = worker;
          worker.onmessage = event => {
            const data = event.data;
            if (worker !== source || !pending || data.id !== pending.id) return;
            if (data.error) { finish(new Error(data.error)); return; }
            if (data.result) { finish(null, data.result); return; }
            try { pending.onProgress?.(data.completed, data.total); }
            catch (error) { finish(error); }
          };
          worker.onerror = event => {
            event.preventDefault();
            if (worker === source) finish(new Error(event.message || "Combat worker failed"));
          };
          worker.onmessageerror = () => { if (worker === source) finish(new Error("Couldn't read the combat worker result")); };
        }
        pending.onProgress = onProgress;
        worker.postMessage({ id, ...request });
      } catch (error) { finish(error); }
    });
  }
  return {
    ready(controls) { return run({ kind: "ready" }, controls); },
    run(party, enemies, options, controls) { return run({ party, enemies, options }, controls); },
    close() {
      closed = true;
      finish(abortError());
      stop();
    }
  };
}
