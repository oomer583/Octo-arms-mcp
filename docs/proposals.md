# Approving a new arm

For a text transformation, start with `recipe_preview` and synthetic examples. If more than one rule matches, answer the suggested question. Once a single rule fits, `recipe_propose` requests permission to install it. The server saves a small list of operations. A recipe has no facility to import code or call a URL.

## JavaScript requires a trusted reviewer

**Migration from v0.3** — New JavaScript installations are off by default. Existing local modules still load on startup, subject to `OCTO_ARMS_ARMS`. The old pre-approval test process and its timeout setting have been retired.

Only an owner prepared to review and trust the entire module should set `OCTO_ARMS_TRUSTED_JS=1` in the server environment and restart. Keep the separate approval secret private. On a restricted installation, the arm filename must also be on the `OCTO_ARMS_ARMS` list. The owner should control the server directory and run a single process with the least privileges it needs.

1. Call `feature_list` to see filenames. Check `tools/list` for active tool names.
2. Send `feature_propose` a name, description, full CommonJS source and usage note. The server checks syntax and flags some common mistakes. It holds the proposal in memory and calculates SHA-256 over the exact UTF-8 bytes. No code runs and no file is written at this step.
3. Open `/review/<id>` on your own server. Authenticate there. Read the source, imports and usage note. Check that the requested behaviour and access match your intent. Decline anything you cannot verify.
4. Approval installs the reviewed bytes and refreshes the tool list. Check `approval_status` for the outcome and refresh `tools/list` before using a new tool. Confirm the behaviour with a harmless example.

**Approving JavaScript gives it the server process’s permissions**, including access to its environment and credentials. It can run at import time and on future reloads. The text scan is advisory. A digest identifies the reviewed bytes but says nothing about the trustworthiness of their author or imported dependencies.

### A minimal proposal

The following fixture lets you inspect a complete proposal without external services. Its handler converts a duration into minutes.

```json
{
  "name": "duration",
  "description": "Convert whole hours to minutes using local arithmetic.",
  "code": "module.exports = { tools: [{ name: 'hours_to_minutes', description: 'Convert whole hours to minutes.', inputSchema: { type: 'object', properties: { hours: { type: 'integer', minimum: 0, maximum: 24 } }, required: ['hours'] }, handler: ({hours}) => { if (!Number.isInteger(hours) || hours < 0 || hours > 24) throw new Error('Expected 0 to 24 hours'); return String(hours * 60); } }] };",
  "usage_note": "For whole hours between 0 and 24. Returns minutes as text."
}
```

Calling `hours_to_minutes` with `{"hours":2}` after approval returns `120`. Use `feature_remove` with `{"name":"duration"}` and approve that separate request to remove the module.

## Limits and recovery

- Use 1–64 lowercase ASCII letters, digits or underscores for the filename, starting with a letter. Provide up to 64 KiB of UTF-8 source, a 500-character description and a 2,000-character usage note. Exclude credentials from all fields.
- Only one pending request can reserve a filename. Denial, expiry or a failed action frees that name. Pending approvals disappear on restart.
- Installation requires a writable directory with hard-link support. The server refuses to replace a file that appeared during review. Removal checks the current source digest and refuses built-in arms.
- If the module fails to load, the server removes the new file and keeps its previous tool registry. If unloading fails, it restores the file. These steps cannot undo prior module side effects, a process exit or a hang.
- Usage notes are appended to `docs/arms-skill.md` after a successful reload. That file is a history. Removal leaves past notes in place. Check the active tool list before relying on them.
- Optional remote JavaScript persistence additionally requires a separate signing key. Only successful local changes are mirrored. Sync happens asynchronously, so check the server logs before relying on a restart to recover an installation or removal.

Run `node --test test/selfdev.test.js test/staging.test.js` for isolated tests of source identity, approval, denial, expiry and rollback.
