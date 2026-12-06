/**
 * Keeps the server's list of regulations in step with `regulations.json` in the data store (the
 * refresh job writes it when Showdown adds a regulation or a new one takes over). Importing this
 * module hooks `getFormat`/`resolveFormat`, so a long-running server notices a change made by
 * another process (the CLI refresh) on its next request. Server only.
 *
 * On the local disk the check is one sync stat call. On object storage (hosting) it can't be sync:
 * the hook starts an async check at most every 30 s, and request paths that need the registry to
 * be current call `registryReady()` first.
 */
import { applyRegistry, onFormatsRead, type Registry } from './formats';
import { dataStore, localStore, type Store } from './refresh/store';

export const REGISTRY_KEY = 'regulations.json';
const REMOTE_EVERY_MS = 30_000;

let stamp = -1;
let lastRemote = 0;
let pending: Promise<void> | null = null;

function apply(text: string | null) {
  let reg: Registry | null = null;
  try { reg = text ? (JSON.parse(text) as Registry) : null; } catch { reg = null; }
  applyRegistry(reg);
}

async function checkRemote() {
  const store = dataStore();
  const m = await store.mtime(REGISTRY_KEY);
  if (m !== stamp) { stamp = m; apply(m ? await store.get(REGISTRY_KEY) : null); }
}

/** Re-apply the registry if its file changed since the last look. */
export function syncRegistry() {
  const local = localStore();
  if (local) {
    const m = local.mtimeSync(REGISTRY_KEY);
    if (m === stamp) return;
    stamp = m;
    apply(m ? local.getSync(REGISTRY_KEY) : null);
    return;
  }
  void registryReady().catch(err => console.error('registry check failed', err));
}

/** Resolves once the registry is current (instant on the local disk). */
export function registryReady(): Promise<void> {
  if (localStore()) { syncRegistry(); return Promise.resolve(); }
  if (pending) return pending;
  if (Date.now() - lastRemote < REMOTE_EVERY_MS) return Promise.resolve();
  lastRemote = Date.now();
  pending = checkRemote().finally(() => { pending = null; });
  return pending;
}

export async function readRegistry(store: Store): Promise<Registry | null> {
  const text = await store.get(REGISTRY_KEY);
  try { return text ? (JSON.parse(text) as Registry) : null; } catch { return null; }
}

/** Save the registry and apply it in this process at once. */
export async function writeRegistry(store: Store, reg: Registry) {
  await store.put(REGISTRY_KEY, JSON.stringify(reg, null, 1));
  applyRegistry(reg);
  if (store === dataStore()) stamp = await store.mtime(REGISTRY_KEY);
}

onFormatsRead(syncRegistry);
syncRegistry();
