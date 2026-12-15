# Velure Artifacts

**Compute Once. Build Beyond.**

Version 0.1.0 — local persistent artifact registry for Velure Compute. Uses the versioned text-analysis artifact schema from [Velure Core](https://github.com/computevelure/velure-core).

## Quick start

Requires Node.js 20+ and Git.

```sh
npm install --ignore-scripts
npm test
```

```js
import { createResolver } from 'velure-core';
import { openRegistry } from './src/registry.mjs';
const registry = await openRegistry({ directory: '.velure/artifacts' });
const core = createResolver();
const result = await registry.resolveText('Velure Compute', input => core.resolveText(input));
console.log(result.mode, result.id);
```

Run the example again with the same directory to reuse the stored result instead of executing it again. The executor can also be an async function calling Velure Runtime.

## Storage guarantees

- Versioned, canonical JSON records indexed by exact SHA-256 request ID.
- Input text is not persisted by this implementation.
- Validate record identity and output digest on every read/write.
- Publish a fully written temporary file with a non-overwriting hard link.
- Idempotent concurrent writes; reject conflicting results.
- Coalesce overlapping cache misses within a single registry instance.

## Limits

Local trusted filesystem only; keep the directory private and do not allow untrusted writers. Hard-link support is required. File contents are synced, but directory metadata is not explicitly synced for power-loss durability. Concurrent processes may execute the same miss; only publication is deduplicated across instances. No quota, pruning, authentication, remote storage, independent proof, or on-chain registry is implemented. A digest alone is not evidence of correct computation or authorship.

[Website](https://velurecompute.tech) · [Runtime](https://github.com/computevelure/velure-runtime)
