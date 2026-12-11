'use strict';
// Multi-tenant front door for Octo-Arms on Cloudflare: one Durable Object + one
// Container per tenant, strict isolation (a tenant's container only ever holds
// that tenant's own memory/arms, never another tenant's).
//
// Flow:
//   1. POST /provision { inviteCode } -> checks the code against INVITE_CODES
//      (a Worker secret, comma separated, each code usable once), then creates
//      a brand-new tenant: a random id, a random OCTO_ARMS_SECRET and a random
//      OCTO_ARMS_APPROVE_SECRET (same shape scripts/setup.js generates), stores
//      the secret -> tenant-id routing in KV, tells that tenant's Durable Object
//      to remember its own two secrets, and returns the two URLs.
//   2. Any request to /mcp/<secret>/... or /approve/<secret>/... is looked up in
//      KV to find which tenant it belongs to, then forwarded untouched to that
//      tenant's Durable Object, which starts (or reuses) that tenant's own
//      container and proxies the request to it. Octo-Arms inside the container
//      checks the SAME secret again on its own (it doesn't know or care it's
//      running behind this hub) - this hub's job is only routing, not auth.
//
// Known limitation, read before you trust this with anything real: only this
// Durable Object's own storage (used for the two secrets) is documented to
// survive a container restart. Whether the CONTAINER's own filesystem - where
// Octo-Arms keeps data/memory.json and arms/ - survives an idle timeout and
// restart is not confirmed. Test a full stop/restart cycle yourself before
// relying on a tenant's memory surviving between sessions.
import { DurableObject } from 'cloudflare:workers';

const PORT = 8080;
const INACTIVITY_TIMEOUT_MS = 15 * 60 * 1000; // stop billing 15 min after last use

export class OctoArmsContainer extends DurableObject {
  starting;
  monitoring;

  constructor(ctx, env) {
    super(ctx, env);
    const container = ctx.container;
    if (container?.running) {
      ctx.blockConcurrencyWhile(() => container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS));
      this.observeExit();
    }
  }

  // RPC, called once by /provision right after this tenant is created - never
  // exposed over HTTP. Durable Object storage (unlike the container's own
  // filesystem) is documented to survive container restarts.
  async configure(mcpSecret, approveSecret) {
    await this.ctx.storage.put({ mcpSecret, approveSecret });
    return { ok: true };
  }

  async fetch(request) {
    const [mcpSecret, approveSecret] = await Promise.all([
      this.ctx.storage.get('mcpSecret'),
      this.ctx.storage.get('approveSecret'),
    ]);
    if (!mcpSecret || !approveSecret) return new Response('Tenant not configured', { status: 500 });

    this.starting ??= this.startAndWaitForPort(mcpSecret, approveSecret).finally(() => {
      this.starting = undefined;
    });
    await this.starting;

    const url = new URL(request.url);
    url.protocol = 'http:';
    url.host = 'container';
    const forwarded = new Request(url, request);
    forwarded.headers.delete('host');
    return this.ctx.container.getTcpPort(PORT).fetch(forwarded);
  }

  async startAndWaitForPort(mcpSecret, approveSecret) {
    const container = this.ctx.container;
    if (!container.running) {
      container.start({
        image: container.images.base,
        instance: 'lite',
        enableInternet: false, // Octo-Arms doesn't need outbound internet to answer MCP calls
        env: {
          OCTO_ARMS_SECRET: mcpSecret,
          OCTO_ARMS_APPROVE_SECRET: approveSecret,
          OCTO_ARMS_HOST: '0.0.0.0',
          OCTO_ARMS_PORT: String(PORT),
        },
      });
    }
    this.observeExit();
    await container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS);
    const port = container.getTcpPort(PORT);
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        const r = await port.fetch('http://container/health', { signal: AbortSignal.timeout(1000) });
        await r.body?.cancel();
        if (r.ok) return;
      } catch {
        /* not listening yet */
      }
      await scheduler.wait(200);
    }
    throw new Error('Octo-Arms container did not become ready on port ' + PORT);
  }

  observeExit() {
    if (this.monitoring) return;
    this.monitoring = this.ctx.container
      .monitor()
      .then(() => console.log('Octo-Arms container exited'))
      .catch((e) => console.error('Octo-Arms container failed:', e))
      .finally(() => {
        this.monitoring = undefined;
      });
    this.ctx.waitUntil(this.monitoring);
  }
}

function randomHex(bytes) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const parts = url.pathname.split('/').filter(Boolean);

    if (parts[0] === 'health') return new Response('ok');

    if (parts[0] === 'provision' && request.method === 'POST') {
      return handleProvision(request, env, url);
    }

    if ((parts[0] === 'mcp' || parts[0] === 'approve') && parts[1]) {
      const tenantId = await env.TOKENS.get(parts[0] + ':' + parts[1]);
      if (!tenantId) return new Response('Not found', { status: 404 });
      const stub = env.OCTO_ARMS_CONTAINER.getByName(tenantId);
      return stub.fetch(request);
    }

    return new Response(
      'Octo-Arms hub. POST /provision with {"inviteCode":"..."} to get your own instance.',
      { status: 404 },
    );
  },
};

async function handleProvision(request, env, url) {
  let body;
  try {
    body = await request.json();
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }
  const inviteCode = String(body?.inviteCode || '').trim();
  if (!inviteCode) return new Response('inviteCode is required', { status: 400 });

  const validCodes = (env.INVITE_CODES || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!validCodes.includes(inviteCode)) return new Response('Invalid invite code', { status: 403 });

  const usedKey = 'invite-used:' + inviteCode;
  // Claim the code before anything else, so two near-simultaneous requests with
  // the same code can't both slip through and create two tenants.
  const already = await env.TOKENS.get(usedKey);
  if (already) return new Response('This invite code has already been used', { status: 403 });
  await env.TOKENS.put(usedKey, '1');

  const tenantId = crypto.randomUUID();
  const mcpSecret = randomHex(24);
  const approveSecret = randomHex(24);

  await env.TOKENS.put('mcp:' + mcpSecret, tenantId);
  await env.TOKENS.put('approve:' + approveSecret, tenantId);

  const stub = env.OCTO_ARMS_CONTAINER.getByName(tenantId);
  await stub.configure(mcpSecret, approveSecret);

  return new Response(
    JSON.stringify(
      {
        mcpUrl: url.origin + '/mcp/' + mcpSecret,
        approveUrl: url.origin + '/approve/' + approveSecret,
        note:
          'Bu iki adres sifre gibidir - kimseyle paylasma. mcpUrl MCP connector ayarina girer. ' +
          'approveUrl sadece senin feature_propose / toolbox_update gibi onay bekleyen islemleri ' +
          'onaylamak icin kullandigin adrestir, hicbir zaman bir AI/modele verilmez.',
      },
      null,
      2,
    ),
    { headers: { 'Content-Type': 'application/json; charset=utf-8' } },
  );
}
