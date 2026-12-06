/**
 * Keeps the server's list of regulations in step with `regulations.json` in the data store (the
 * refresh job writes it when Showdown adds a regulation or a new one takes over). Importing this
 * module hooks `getFormat`/`resolveFormat`, so a long-running server notices a change made by
 * another process (the CLI refresh) on its next request. Server only.
 */
import { applyRegistry, onFormatsRead, type Registry } from './formats';
import { dataStore, type Store } from './refresh/store';

export const REGISTRY_KEY = 'regulations.json';

let stamp = -1;

/** Re-apply the registry if its file changed since the last look (one stat call). */
export function syncRegistry() {
  const store = dataStore();
  const m = store.mtimeSync(REGISTRY_KEY);
  if (m === stamp) return;
  stamp = m;
  let reg: Registry | null = null;
  if (m) { try { reg = JSON.parse(store.getSync(REGISTRY_KEY) ?? 'null') as Registry | null; } catch { reg = null; } }
  applyRegistry(reg);
}

export async function readRegistry(store: Store): Promise<Registry | null> {
  const text = await store.get(REGISTRY_KEY);
  try { return text ? (JSON.parse(text) as Registry) : null; } catch { return null; }
}

/** Save the registry and apply it in this process at once. */
export async function writeRegistry(store: Store, reg: Registry) {
  await store.put(REGISTRY_KEY, JSON.stringify(reg, null, 1));
  applyRegistry(reg);
  if (store === dataStore()) stamp = dataStore().mtimeSync(REGISTRY_KEY);
}

onFormatsRead(syncRegistry);
syncRegistry();
