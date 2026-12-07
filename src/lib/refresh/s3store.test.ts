import { describe, it, expect, beforeEach } from 'vitest';
import { S3Store } from './s3store';

/** A tiny in-memory S3 that answers the commands S3Store sends. */
function fakeS3(store: S3Store, pageSize = 2) {
  const objects = new Map<string, { body: string; at: Date }>();
  const err = (code: number, name: string) => Object.assign(new Error(name), { name, $metadata: { httpStatusCode: code } });
  (store as unknown as { s3: { send: (c: { constructor: { name: string }; input: Record<string, unknown> }) => Promise<unknown> } }).s3 = {
    async send(cmd) {
      const i = cmd.input as Record<string, string & { Objects: Array<{ Key: string }> }>;
      switch (cmd.constructor.name) {
        case 'PutObjectCommand':
          if (i.IfNoneMatch === '*' && objects.has(i.Key)) throw err(412, 'PreconditionFailed');
          objects.set(i.Key, { body: i.Body, at: new Date() });
          return {};
        case 'GetObjectCommand': {
          const o = objects.get(i.Key);
          if (!o) throw err(404, 'NoSuchKey');
          return { Body: { transformToString: async () => o.body }, LastModified: o.at };
        }
        case 'HeadObjectCommand': {
          const o = objects.get(i.Key);
          if (!o) throw err(404, 'NotFound');
          return { LastModified: o.at };
        }
        case 'DeleteObjectCommand': objects.delete(i.Key); return {};
        case 'DeleteObjectsCommand': for (const o of (i.Delete as unknown as { Objects: Array<{ Key: string }> }).Objects) objects.delete(o.Key); return {};
        case 'ListObjectsV2Command': {
          const keys = [...objects.keys()].filter(k => k.startsWith(i.Prefix)).sort();
          const contents: string[] = [];
          const prefixes = new Set<string>();
          for (const k of keys) {
            const rest = k.slice(i.Prefix.length);
            if (i.Delimiter && rest.includes('/')) prefixes.add(i.Prefix + rest.slice(0, rest.indexOf('/') + 1));
            else contents.push(k);
          }
          const start = Number(i.ContinuationToken ?? 0);
          const page = contents.slice(start, start + pageSize);
          const more = start + pageSize < contents.length;
          return {
            Contents: page.map(Key => ({ Key })), CommonPrefixes: start ? [] : [...prefixes].map(Prefix => ({ Prefix })),
            IsTruncated: more, NextContinuationToken: more ? String(start + pageSize) : undefined,
          };
        }
      }
      throw new Error(`unexpected ${cmd.constructor.name}`);
    },
  };
  return objects;
}

let store: S3Store;
let objects: Map<string, { body: string; at: Date }>;
beforeEach(() => {
  store = new S3Store({ bucket: 'b', accessKeyId: 'x', secretAccessKey: 'y', prefix: 'vgc' });
  objects = fakeS3(store);
});

describe('S3Store', () => {
  it('reads, writes and lists one level like a folder, across pages, under its prefix', async () => {
    expect(await store.get('stats/a.json')).toBeNull();
    for (const k of ['replays/f/raw/1.json', 'replays/f/raw/2.json', 'replays/f/raw/3.json', 'replays/f/days/d.json', 'replays/f/manifest.json']) await store.put(k, k);
    expect([...objects.keys()].every(k => k.startsWith('vgc/'))).toBe(true);
    expect(await store.get('replays/f/manifest.json')).toBe('replays/f/manifest.json');
    expect((await store.list('replays/f/raw')).sort()).toEqual(['replays/f/raw/1.json', 'replays/f/raw/2.json', 'replays/f/raw/3.json']);
    expect((await store.list('replays/f/')).sort()).toEqual(['replays/f/days', 'replays/f/manifest.json', 'replays/f/raw']);
  });

  it('removes a folder with everything under it, and knows mtimes', async () => {
    await store.put('replays/f/raw/1.json', '1');
    await store.put('replays/f/raw/2.json', '2');
    await store.put('replays/f/keep.json', 'k');
    expect(await store.mtime('replays/f/keep.json')).toBeGreaterThan(0);
    await store.remove('replays/f/raw');
    expect(await store.list('replays/f/raw')).toEqual([]);
    expect(await store.get('replays/f/keep.json')).toBe('k');
    expect(await store.mtime('replays/f/raw/1.json')).toBe(0);
    expect(await store.mtime('nothing.json')).toBe(0);
  });

  it('gives a lock to one holder at a time, and takes over an expired one', async () => {
    const a = await store.lock('refresh', 60_000);
    expect(a).toBeTruthy();
    expect(await store.lock('refresh', 60_000)).toBeNull();
    await a!();
    const b = await store.lock('refresh', -1); // already expired
    expect(b).toBeTruthy();
    expect(await store.lock('refresh', 60_000)).toBeTruthy();
  });

  it('retries a dropped connection, but not a real error', async () => {
    const s3 = (store as unknown as { s3: { send: (c: unknown) => Promise<unknown> } }).s3;
    const real = s3.send.bind(s3);
    let drops = 1;
    s3.send = async c => {
      if (drops-- > 0) throw Object.assign(new Error('write ECONNABORTED'), { code: 'ECONNABORTED', $metadata: { attempts: 1 } });
      return real(c);
    };
    await store.put('stats/a.json', 'ok');
    expect(await store.get('stats/a.json')).toBe('ok');
    drops = 0;
    s3.send = async () => { throw Object.assign(new Error('AccessDenied'), { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } }); };
    await expect(store.put('stats/b.json', 'x')).rejects.toThrow('AccessDenied');
  });

  it('locks without conditional writes, for stores that reject them (Backblaze B2)', async () => {
    const s3 = (store as unknown as { s3: { send: (c: { input: Record<string, unknown> }) => Promise<unknown> } }).s3;
    const real = s3.send.bind(s3);
    s3.send = async c => {
      if (c.input.IfNoneMatch) throw Object.assign(new Error('NotImplemented'), { name: 'NotImplemented', $metadata: { httpStatusCode: 501 } });
      return real(c);
    };
    const release = await store.lock('refresh', 60_000);
    expect(release).toBeTruthy();
    expect(await store.lock('refresh', 60_000)).toBeNull(); // held
    await release!();
    expect(await store.lock('refresh', 60_000)).toBeTruthy(); // free again
  });
});
