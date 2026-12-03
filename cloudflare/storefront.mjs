import { createServer } from 'node:http';
import { httpServerHandler } from 'cloudflare:node';
import { DurableObject } from 'cloudflare:workers';
import { requestDatabase } from '../src/server/runtimeStore.ts';

export class StoreState extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS records(collection TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(collection, id))');
  }
  async fetch(request) {
    const { app } = await import('../server.ts');
    this.api ??= httpServerHandler(createServer((req, res) => requestDatabase.run(this.sql, () => app(req, res))));
    return this.api.fetch(request);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname === 'www.goddog.space') {
      url.hostname = 'goddog.space';
      return Response.redirect(url.href, request.method === 'GET' || request.method === 'HEAD' ? 301 : 308);
    }
    if (url.pathname === '/worker-health' && request.method === 'GET') {
      const bytes = new TextEncoder();
      const paymentBindingsReady = Boolean(env.NEWEBPAY_MERCHANT_ID?.trim()) &&
        bytes.encode(env.NEWEBPAY_HASH_KEY?.trim() || '').length === 32 &&
        bytes.encode(env.NEWEBPAY_HASH_IV?.trim() || '').length === 16;
      const binding = env.FIREBASE_SERVICE_ACCOUNT_JSON;
      const firestoreCredentialPresent = typeof binding === 'string' ? Boolean(binding.trim()) : Boolean(binding);
      return Response.json({ service: 'goddog', runtime: 'cloudflare-workers', paymentBindingsReady, firestoreCredentialPresent }, {
        headers: { 'Cache-Control': 'no-store' },
      });
    }
    const { pathname } = url;
    if ((pathname === '/' && request.method === 'POST') ||
        /^\/(?:\.well-known\/)?apple-developer-merchantid-domain-association(?:\.txt)?$/.test(pathname) ||
        pathname === '/api' || pathname.startsWith('/api/') || pathname.startsWith('/__/')) {
      return env.STORE_STATE.getByName('store').fetch(request);
    }
    if (pathname === '/catalog_snapshot.json') {
      const response = await env.STORE_STATE.getByName('store').fetch(request);
      if (response.status !== 404) return response;
    }
    return env.ASSETS.fetch(request);
  },
};
