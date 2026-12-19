// Tiny event bus: hub.on(name, fn) returns an unsubscribe function; hub.emit(name, payload).
const handlers = new Map();
export const hub = {
  on(name, fn) {
    if (!handlers.has(name)) handlers.set(name, new Set());
    handlers.get(name).add(fn);
    return () => handlers.get(name).delete(fn);
  },
  emit(name, payload) {
    for (const fn of handlers.get(name) || []) {
      try { fn(payload); } catch (e) { console.error(`[hub] ${name} handler failed`, e); }
    }
  }
};
