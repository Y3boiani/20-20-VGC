/**
 * Where the refresh pipeline keeps its data. The job only talks to this interface, so moving to a
 * server later means writing an object-storage or database version of `Store`; nothing else changes.
 * Keys are slash-separated paths such as `replays/<format>/raw/<id>.json`.
 */
import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import { S3Store, s3ConfigFromEnv } from './s3store';

export interface Store {
  get(key: string): Promise<string | null>;
  /** Atomic: readers see the old value or the new one, never half a file. */
  put(key: string, data: string): Promise<void>;
  /** Keys directly under a prefix (one level, like a folder listing). */
  list(prefix: string): Promise<string[]>;
  remove(key: string): Promise<void>;
  /** Last-modified time in ms, or 0 when missing. */
  mtime(key: string): Promise<number>;
  /** Takes a named lock for `ttlMs`; returns a release function, or null when someone holds it. */
  lock(name: string, ttlMs: number): Promise<(() => Promise<void>) | null>;
}

export const DATA_ROOT = path.join(process.cwd(), 'data');

export class FsStore implements Store {
  constructor(readonly root: string = DATA_ROOT) {}
  private file(key: string) { return path.join(this.root, ...key.split('/')); }

  async get(key: string) {
    try { return await fsp.readFile(this.file(key), 'utf8'); } catch { return null; }
  }
  async put(key: string, data: string) {
    const f = this.file(key);
    await fsp.mkdir(path.dirname(f), { recursive: true });
    const tmp = `${f}.${process.pid}.${Date.now()}.tmp`;
    await fsp.writeFile(tmp, data);
    await fsp.rename(tmp, f);
  }
  async list(prefix: string) {
    try {
      const dir = this.file(prefix.replace(/\/$/, ''));
      return (await fsp.readdir(dir, { withFileTypes: true })).filter(e => !e.name.endsWith('.tmp')).map(e => `${prefix.replace(/\/$/, '')}/${e.name}`);
    } catch { return []; }
  }
  async remove(key: string) {
    await fsp.rm(this.file(key), { recursive: true, force: true });
  }
  async mtime(key: string) {
    try { return (await fsp.stat(this.file(key))).mtimeMs; } catch { return 0; }
  }
  /** Sync read for small files the app checks on every request (the regulation registry). */
  getSync(key: string) {
    try { return fs.readFileSync(this.file(key), 'utf8'); } catch { return null; }
  }
  /** Sync variant for the app's hot path (usage cache key). */
  mtimeSync(key: string) {
    try { return fs.statSync(this.file(key)).mtimeMs; } catch { return 0; }
  }
  async lock(name: string, ttlMs: number) {
    const f = this.file(`locks/${name}.lock`);
    await fsp.mkdir(path.dirname(f), { recursive: true });
    const take = async () => {
      // 'wx' fails when the file exists, so only one process gets it.
      await fsp.writeFile(f, JSON.stringify({ pid: process.pid, until: Date.now() + ttlMs }), { flag: 'wx' });
      return async () => { await fsp.rm(f, { force: true }); };
    };
    try { return await take(); } catch {
      // Held: take it over only if the holder's time ran out (a crashed run).
      try {
        const held = JSON.parse(await fsp.readFile(f, 'utf8')) as { until: number };
        if (held.until > Date.now()) return null;
        await fsp.rm(f, { force: true });
        return await take();
      } catch { return null; }
    }
  }
}

let shared: Store | null = null;
/**
 * The app's store: S3-compatible object storage when STORE_BUCKET is set (hosting), else the
 * `data/` folder on this machine.
 */
export const NO_BUCKET = "This site isn't connected to its data bucket. Set STORE_BUCKET, STORE_REGION, STORE_ACCESS_KEY_ID and STORE_SECRET_ACCESS_KEY in the hosting environment variables, then redeploy.";

export function dataStore(): Store {
  if (!shared) {
    const cfg = s3ConfigFromEnv();
    // Vercel's disk is read-only: without a bucket nothing can be stored, so say so plainly.
    if (!cfg && process.env.VERCEL) throw new Error(NO_BUCKET);
    shared = cfg ? new S3Store(cfg) : new FsStore();
  }
  return shared;
}

/** The local store, when the app runs on one (lets hot paths use FsStore's sync reads). */
export function localStore(): FsStore | null {
  const s = dataStore();
  return s instanceof FsStore ? s : null;
}
