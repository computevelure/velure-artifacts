import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createResolver } from 'velure-core';
import { openRegistry } from '../src/registry.mjs';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'velure-artifacts-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return { directory, registry: await openRegistry({ directory }) };
}
const execute = input => createResolver().resolveText(input);

test('persists an artifact across new registry instances', async t => {
  const { directory, registry } = await fixture(t);
  const a = execute('Velure Compute');
  const first = await registry.put(a);
  assert.equal(first.created, true);
  const second = await openRegistry({ directory });
  assert.deepEqual(await second.get(a.id), first.artifact);
  assert.deepEqual(await second.listIds(), [a.id]);
  assert.equal((await second.put(a)).created, false);
  assert.equal(await second.get('0'.repeat(64)), null);
});
test('rejects traversal, invalid artifacts and corrupted disk contents', async t => {
  const { directory, registry } = await fixture(t);
  const a = execute('hello world');
  await assert.rejects(registry.get('../outside'), { code: 'INVALID_ID' });
  await assert.rejects(registry.put({ ...a, words: 99 }), { code: 'INVALID_ARTIFACT' });
  await registry.put(a);
  await writeFile(join(directory, a.id + '.json'), '{broken');
  await assert.rejects(registry.get(a.id), { code: 'CORRUPT_RECORD' });
});
test('concurrent puts are idempotent and conflicting digests never overwrite', async t => {
  const { directory, registry } = await fixture(t);
  const a = execute('hello world');
  const second = await openRegistry({ directory });
  const results = await Promise.all([registry.put(a), second.put(a)]);
  assert.equal(results.filter(r => r.created).length, 1);
  const forged = { ...a, words: 1 };
  forged.outputDigest = createHash('sha256').update(JSON.stringify([forged.schema, forged.id, forged.task, forged.words, forged.characters])).digest('hex');
  await assert.rejects(second.put(forged), { code: 'CONFLICT' });
  assert.equal((await registry.get(a.id)).words, 2);
});
test('reuses persisted results without invoking the executor', async t => {
  const { directory, registry } = await fixture(t);
  let count = 0;
  const first = await registry.resolveText('hello', input => { count++; return execute(input); });
  const reopened = await openRegistry({ directory });
  const second = await reopened.resolveText('hello', () => { throw new Error('unexpected execution'); });
  assert.equal(first.mode, 'execute');
  assert.equal(second.mode, 'reuse');
  assert.equal(first.outputDigest, second.outputDigest);
  assert.equal(count, 1);
});
test('coalesces concurrent misses in one instance and permits retry after failure', async t => {
  const { registry } = await fixture(t);
  let count = 0;
  const executor = async input => {
    count++;
    await new Promise(resolve => setTimeout(resolve, 30));
    return execute(input);
  };
  const results = await Promise.all([registry.resolveText('same', executor), registry.resolveText('same', executor)]);
  assert.equal(count, 1);
  assert.deepEqual(results.map(r => r.mode).sort(), ['execute','reuse']);
  await assert.rejects(registry.resolveText('retry', () => execute('wrong')), { code: 'IDENTITY_MISMATCH' });
  assert.equal((await registry.resolveText('retry', execute)).mode, 'execute');
});
