# Recovering after a restart

The simplest deployment uses one process and a persistent disk. Back up the graph, recipes and any custom modules separately. A mirror is optional. Enabling one sends the corresponding data to your Redis provider.

| Data | Local location | Remote behaviour |
| --- | --- | --- |
| Memory graph | `OCTO_ARMS_MEMORY_FILE` or `data/memory.json` | Optional graph snapshot |
| Approved recipes | `OCTO_ARMS_RECIPE_DIR` or `data/recipes/` | Local only |
| Approved JavaScript | `arms/*.js` | Separately enabled, signed source |
| Usage notes | `docs/arms-skill.md` | Local only |
| Pending reviews | Process memory | Discarded on restart |

## Memory

Set `UPSTASH_REDIS_REST_URL` to your HTTPS REST endpoint and `UPSTASH_REDIS_REST_TOKEN` in the server environment or its private `.env`. Either missing value disables remote sync. Keep each installation on a dedicated database or choose independent key names. The default graph key is `octo_arms_memory`, configurable via `OCTO_ARMS_MEMORY_KEY`.

The server keeps an existing local graph. On an empty disk it checks the remote record's size, structure, IDs, field types and link endpoints before installing it. Restoring requires a writable filesystem with hard-link support. The mirror stores readable JSON. Anyone with database write access can alter its contents, so treat retrieved text as data and protect the database.

Local saves complete before network sync. One upload runs at a time. While it runs, the newest pending snapshot replaces superseded snapshots. Each request has a five-second deadline. Limits are 4 MiB per graph and 16 MiB per decoded REST response. A failed upload leaves the local graph available. A later save attempts another upload.

**If cold restore fails**, the server continues locally and pauses graph uploads for that process to protect the existing remote copy. Preserve any new local data, resolve connectivity or validation errors, then compare both copies before restarting. To restore from Redis, keep a backup and point `OCTO_ARMS_MEMORY_FILE` at a fresh path. Octo-Arms does not merge divergent graphs.

## Optional signed JavaScript

Read [the JavaScript review guide](proposals.md) first. Keep the settings below disabled when working only with recipes.

1. Configure the Redis endpoint and token above. Enable `OCTO_ARMS_TRUSTED_JS=1` only for modules you can review and trust.
2. Store an independent, randomly generated `OCTO_ARMS_ARM_SIGNING_KEY` in the server's secret settings. Use at least 32 characters. Reusing the MCP secret, approval secret or Redis token disables this mirror. Keep a private backup of the signing key separate from Redis.
3. If using an arm allowlist, include `selfdev` and the intended custom module names. Restart and approve each new module through the normal review flow. Successful installs and removals update a Redis hash in order.

The hash name is `octo_arms_arms_index:signed:v1`. Set `OCTO_ARMS_ARMS_INDEX_KEY` to change the prefix. Every record has an HMAC-SHA-256 over the format version, namespace, module name and exact UTF-8 source. The mirror protocol sends the source and authentication tag. The signing key stays on the host. All records must pass authentication, naming and source checks before any new file is installed. Restore accepts at most 128 entries, each with up to 64 KiB of source. A reserved name or conflicting local file stops the restore. Identical local files stay in place.

**Upgrading from v0.3 or rotating keys** — Keep a trusted copy of your old sources. Start with a fresh hash prefix and a clean deployment. Inspect the sources and re-propose each module you still want. The server ignores unsigned legacy records and leaves them untouched. Existing local JavaScript files can still load even with future installations disabled.

## What can still go wrong

- A process can stop before a background write finishes. A failed deletion or replayed, previously signed record can bring back old code after a restart. Signatures authenticate source and name. They cannot establish freshness or protect against a compromised server. Approved JavaScript runs with the server's privileges.
- A lost or changed signing key prevents restore. Signed source must still be compatible with the new server's tool registry. Verify the current tool list after upgrading.
- This is a single-writer design. Two instances sharing a key can overwrite each other's snapshots. Keep separate backups, especially before changing hosts or keys.

The automated checks use in-process responses and a loopback Redis stand-in. They do not require an account or verify a hosted provider.

```sh
node --test test/remotemem.test.js test/remotearms.test.js test/memory_persistence.test.js
```
