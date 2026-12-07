/**
 * The data store on S3-compatible object storage (Cloudflare R2, AWS S3, MinIO, ...), for hosts
 * with no lasting disk such as Vercel. Same keys as FsStore; see `dataStore()` for when it's used.
 *
 * Every page view asks for a few modification times (usage, rule book, regulations), so those are
 * remembered for `STAMP_TTL_MS`: a refresh shows up on other server instances within that time.
 */
import {
  DeleteObjectCommand, DeleteObjectsCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command,
  PutObjectCommand, S3Client,
} from '@aws-sdk/client-s3';
import type { Store } from './store';

const STAMP_TTL_MS = 30_000;

export interface S3Config { bucket: string; endpoint?: string; region?: string; accessKeyId: string; secretAccessKey: string; prefix?: string }

/** Reads the S3 settings from the environment, or null when no bucket is configured. */
export function s3ConfigFromEnv(env = process.env): S3Config | null {
  if (!env.STORE_BUCKET) return null;
  if (!env.STORE_ACCESS_KEY_ID || !env.STORE_SECRET_ACCESS_KEY) throw new Error('STORE_BUCKET is set but STORE_ACCESS_KEY_ID or STORE_SECRET_ACCESS_KEY is missing.');
  return {
    bucket: env.STORE_BUCKET,
    endpoint: env.STORE_ENDPOINT || undefined,
    region: env.STORE_REGION || 'auto',
    accessKeyId: env.STORE_ACCESS_KEY_ID,
    secretAccessKey: env.STORE_SECRET_ACCESS_KEY,
    prefix: env.STORE_PREFIX || '',
  };
}

const status = (e: unknown) => (e as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;

export class S3Store implements Store {
  private s3: S3Client;
  private bucket: string;
  private prefix: string;
  private stamps = new Map<string, { ms: number; at: number }>();

  constructor(cfg: S3Config) {
    this.s3 = new S3Client({
      region: cfg.region ?? 'auto', endpoint: cfg.endpoint, forcePathStyle: !!cfg.endpoint,
      credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    });
    this.bucket = cfg.bucket;
    this.prefix = cfg.prefix ? cfg.prefix.replace(/\/?$/, '/') : '';
  }
  private k(key: string) { return this.prefix + key; }

  /**
   * One call, retried on a dropped connection or a 5xx (the SDK doesn't retry a socket that dies
   * mid-write), so one network hiccup doesn't end a 10-minute refresh. Not used for the lock.
   */
  private async retry<T>(call: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await call();
      } catch (e) {
        const code = (e as { code?: string }).code ?? '';
        const transient = /^(ECONNRESET|ECONNABORTED|ECONNREFUSED|EPIPE|ETIMEDOUT|EAI_AGAIN|UND_ERR_SOCKET)$/.test(code)
          || (status(e) ?? 0) >= 500 || /socket hang up/i.test((e as Error).message ?? '');
        if (!transient || attempt >= 4) throw e;
        await new Promise(r => setTimeout(r, 250 * 2 ** attempt));
      }
    }
  }
  private send = ((cmd: Parameters<S3Client['send']>[0]) => this.retry(() => this.s3.send(cmd))) as S3Client['send'];

  private unk(key: string) { return key.slice(this.prefix.length); }

  async get(key: string) {
    try {
      const r = await this.send(new GetObjectCommand({ Bucket: this.bucket, Key: this.k(key) }));
      if (r.LastModified) this.stamps.set(key, { ms: r.LastModified.getTime(), at: Date.now() });
      return (await r.Body?.transformToString('utf-8')) ?? null;
    } catch (e) {
      if (status(e) === 404 || (e as Error).name === 'NoSuchKey') return null;
      throw e;
    }
  }

  /** S3 writes are atomic: readers see the old object or the new one. */
  async put(key: string, data: string) {
    await this.send(new PutObjectCommand({ Bucket: this.bucket, Key: this.k(key), Body: data, ContentType: 'application/json' }));
    this.stamps.set(key, { ms: Date.now(), at: Date.now() });
  }

  /** One level under the prefix, like a folder listing: objects and "folders" (common prefixes). */
  async list(prefix: string) {
    const base = prefix.replace(/\/$/, '');
    const out: string[] = [];
    let token: string | undefined;
    do {
      const r = await this.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: this.k(`${base}/`), Delimiter: '/', ContinuationToken: token }));
      for (const c of r.Contents ?? []) if (c.Key) out.push(this.unk(c.Key));
      for (const p of r.CommonPrefixes ?? []) if (p.Prefix) out.push(this.unk(p.Prefix).replace(/\/$/, ''));
      token = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (token);
    return out;
  }

  /** Every key under a prefix, at any depth. */
  async listAll(prefix = '') {
    const out: string[] = [];
    let token: string | undefined;
    do {
      const r = await this.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: this.k(prefix), ContinuationToken: token }));
      for (const c of r.Contents ?? []) if (c.Key) out.push(this.unk(c.Key));
      token = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (token);
    return out;
  }

  /** Like FsStore: removes the key and, if it names a folder, everything under it. */
  async remove(key: string) {
    const base = key.replace(/\/$/, '');
    await this.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: this.k(base) })).catch(() => {});
    const under = await this.listAll(`${base}/`);
    for (let i = 0; i < under.length; i += 1000) {
      await this.send(new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: under.slice(i, i + 1000).map(x => ({ Key: this.k(x) })), Quiet: true } }));
    }
    for (const k of [base, ...under]) this.stamps.set(k, { ms: 0, at: Date.now() });
  }

  async mtime(key: string) {
    const hit = this.stamps.get(key);
    if (hit && Date.now() - hit.at < STAMP_TTL_MS) return hit.ms;
    let ms = 0;
    try {
      const r = await this.send(new HeadObjectCommand({ Bucket: this.bucket, Key: this.k(key) }));
      ms = r.LastModified?.getTime() ?? 0;
    } catch (e) {
      if (status(e) !== 404 && (e as Error).name !== 'NotFound') throw e;
    }
    this.stamps.set(key, { ms, at: Date.now() });
    return ms;
  }

  /** A lock object written only if absent (If-None-Match), taken over once its time runs out. */
  async lock(name: string, ttlMs: number) {
    const key = `locks/${name}.lock`;
    const take = async () => {
      await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: this.k(key), Body: JSON.stringify({ until: Date.now() + ttlMs }), IfNoneMatch: '*' }));
      return async () => { await this.remove(key); };
    };
    try { return await take(); } catch (e) {
      // Some S3-compatible stores (Backblaze B2, older MinIO) don't support conditional writes and
      // reject the header. Fall back to read-then-write: not atomic, but the GitHub workflow's
      // concurrency group already keeps two refreshes from running at once.
      if (status(e) !== 412 && status(e) !== 409) {
        const held = JSON.parse((await this.get(key).catch(() => null)) ?? '{}') as { until?: number };
        if ((held.until ?? 0) > Date.now()) return null;
        await this.put(key, JSON.stringify({ until: Date.now() + ttlMs }));
        return async () => { await this.remove(key); };
      }
      try {
        const held = JSON.parse((await this.get(key)) ?? '{}') as { until?: number };
        if ((held.until ?? 0) > Date.now()) return null;
        await this.remove(key);
        return await take();
      } catch { return null; }
    }
  }
}
