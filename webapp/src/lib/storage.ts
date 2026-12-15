/**
 * A JSON value in localStorage that never throws. When storage is unavailable
 * (private mode, quota, blocked) writes are kept in memory for the session.
 */
export function createStore<T>(key: string, fallback: T) {
  let memory: T | undefined;
  return {
    read(): T {
      try {
        const raw = localStorage.getItem(key);
        return raw === null ? fallback : (JSON.parse(raw) as T);
      } catch {
        return memory ?? fallback;
      }
    },
    write(value: T): void {
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch {
        memory = value;
      }
    },
  };
}
