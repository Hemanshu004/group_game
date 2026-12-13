/**
 * Tiny typed event bus between React (menus, panels) and a Phaser scene.
 * It remembers the last payload of each event, so a scene that starts
 * late still gets the current data.
 */
export class Bridge<E extends Record<string, unknown>> {
  private handlers = new Map<keyof E, Set<(p: never) => void>>();
  private last = new Map<keyof E, unknown>();

  on<K extends keyof E>(event: K, fn: (payload: E[K]) => void): () => void {
    let set = this.handlers.get(event);
    if (!set) this.handlers.set(event, (set = new Set()));
    set.add(fn as (p: never) => void);
    return () => set!.delete(fn as (p: never) => void);
  }

  emit<K extends keyof E>(event: K, payload: E[K]) {
    this.last.set(event, payload);
    this.handlers.get(event)?.forEach((fn) => (fn as (p: E[K]) => void)(payload));
  }

  latest<K extends keyof E>(event: K): E[K] | undefined {
    return this.last.get(event) as E[K] | undefined;
  }
}
