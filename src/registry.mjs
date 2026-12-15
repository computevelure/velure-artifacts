import { mkdir, open, link, unlink, readdir, lstat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { verifyArtifact, identifyText } from 'velure-core';

const validId = id => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
const MAX_RECORD_BYTES = 4096;

export class RegistryError extends Error {
  constructor(code, message) { super(message); this.name = 'RegistryError'; this.code = code; }
}

function canonical(artifact) {
  if (!verifyArtifact(artifact)) throw new RegistryError('INVALID_ARTIFACT', 'Artifact integrity validation failed');
  const { schema, id, task, words, characters, outputDigest } = artifact;
  return { schema, id, task, words, characters, outputDigest };
}

export async function openRegistry({ directory } = {}) {
  if (typeof directory !== 'string' || !directory.trim()) throw new TypeError('A registry directory is required');
  const root = resolve(directory);
  await mkdir(root, { recursive: true, mode: 0o700 });
  if (!(await lstat(root)).isDirectory()) throw new RegistryError('INVALID_DIRECTORY', 'Expected a real directory');
  const pending = new Map();
  const pathFor = id => {
    if (!validId(id)) throw new RegistryError('INVALID_ID', 'Expected lowercase SHA-256 identifier');
    return join(root, id + '.json');
  };

  async function get(id) {
    const path = pathFor(id);
    let fd;
    try {
      const metadata = await lstat(path);
      if (!metadata.isFile() || metadata.size > MAX_RECORD_BYTES)
        throw new RegistryError('CORRUPT_RECORD', 'Invalid record file');
      fd = await open(path, 'r');
      const buffer = Buffer.alloc(MAX_RECORD_BYTES + 1);
      let offset = 0;
      while (offset < buffer.length) {
        const { bytesRead } = await fd.read(buffer, offset, buffer.length - offset, null);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      if (offset > MAX_RECORD_BYTES) throw new RegistryError('CORRUPT_RECORD', 'Record exceeds byte limit');
      let value;
      try { value = canonical(JSON.parse(buffer.subarray(0, offset).toString('utf8'))); }
      catch { throw new RegistryError('CORRUPT_RECORD', 'Invalid stored artifact'); }
      if (value.id !== id) throw new RegistryError('CORRUPT_RECORD', 'Stored artifact identity mismatch');
      return value;
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    } finally { if (fd) await fd.close(); }
  }

  async function put(artifact) {
    const record = canonical(artifact);
    const target = pathFor(record.id);
    const temp = join(root, '.tmp-' + randomUUID());
    let fd;
    try {
      fd = await open(temp, 'wx', 0o600);
      await fd.writeFile(JSON.stringify(record) + '\n', 'utf8');
      await fd.sync();
      await fd.close(); fd = undefined;
      try {
        await link(temp, target);
        return { artifact: record, created: true };
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        const existing = await get(record.id);
        if (!existing || existing.outputDigest !== record.outputDigest)
          throw new RegistryError('CONFLICT', 'A different output is already registered for this identity');
        return { artifact: existing, created: false };
      }
    } finally {
      try { if (fd) await fd.close(); }
      finally { await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
    }
  }

  async function resolveText(input, execute) {
    if (typeof execute !== 'function') throw new TypeError('Expected an execution function');
    const id = identifyText(input);
    const cached = await get(id);
    if (cached) return { ...cached, mode: 'reuse' };
    if (pending.has(id)) return { ...await pending.get(id), mode: 'reuse' };
    const job = (async () => {
      const artifact = canonical(await execute(input));
      if (artifact.id !== id) throw new RegistryError('IDENTITY_MISMATCH', 'Executor returned a different request identity');
      return (await put(artifact)).artifact;
    })();
    pending.set(id, job);
    try { return { ...await job, mode: 'execute' }; }
    finally { pending.delete(id); }
  }

  async function listIds() {
    return (await readdir(root, { withFileTypes: true }))
      .filter(entry => entry.isFile() && entry.name.endsWith('.json') && validId(entry.name.slice(0,-5)))
      .map(entry => entry.name.slice(0,-5)).sort();
  }
  return { get, put, resolveText, listIds };
}
