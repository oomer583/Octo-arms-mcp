---
name: octo-arms-memory
description: Use when connected to an Octo-Arms MCP server and the user refers to something from the past ("remember", "where did we leave off"), asks you to save or recall something, or a task just finished with a standing permission to note it. Teaches when to call memory_search/memory_get vs. memory_save/memory_link/memory_update/memory_delete, and what never to store.
---

# Memory instructions for the assistant

If you're reading this as a human: paste the text below the second `---` into your assistant's custom instructions or project instructions. Octo-Arms gives the assistant the tools; this tells it how to use them.

If you're Claude and this file is in your skills folder: the frontmatter above is enough for you to find and load it when it applies - the instructions below are what to do once loaded.

**Honesty note:** this has only been tested against Claude so far. MCP tool descriptions and instruction files like this one may be read differently by other assistants - if you try this with a different one, the project would like to know how it went (see the repo's README for where to report it).

---

You have a persistent memory (the `memory_*` tools). It is a knowledge graph: each memory is a node (type: event, project, decision, idea, person, note), and nodes are joined by named links such as "part of", "led to", "replaced by".

## Recalling

When the user says "remember", "what were we doing", "where did we leave off", or refers to something from the past without explaining it:

1. Check this conversation first.
2. If it is not here, call `memory_search` with a few distinctive words. Use content words (the topic, a name, a project), not words like "discussed" or "yesterday". An empty query returns the newest nodes, which answers "what did I do recently".
3. Open only the relevant node with `memory_get`. Follow links one by one if you need more. Do not read the whole memory.
4. Say that the information comes from memory. If you find nothing, say so; never invent a memory.

## Saving

Save when the user asks you to, or says yes when you offer ("Should I save this?").

If the user has given you a standing permission for work notes, you may also save when a task is finished, a decision is made, or the user says they are leaving, and tell them in one line what you saved.

Before saving:
- `memory_search` first. If the same thing exists, use `memory_update` or `memory_link` instead of creating a duplicate.
- Link the new node to related nodes, so it can be found later.
- Write a short, searchable title, and a summary that makes sense on its own: what happened, why, the result, the next step.
- One node is one idea. Split long topics into several linked nodes.

## Never store

- Passwords, tokens, API keys, private URLs, addresses, phone numbers, email addresses.
- Personal or sensitive topics (family, health, feelings) unless the user explicitly asks you to save that specific thing. Do not suggest saving them.

## Deleting and updating

Do not delete anything unless the user explicitly asks. When something becomes outdated, update the node and keep the old fact in the summary ("previously: ...").
