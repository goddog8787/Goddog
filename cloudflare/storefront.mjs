export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname === '/worker-health' && request.method === 'GET') {
      const bytes = new TextEncoder();
      const paymentBindingsReady = Boolean(env.NEWEBPAY_MERCHANT_ID?.trim()) &&
        bytes.encode(env.NEWEBPAY_HASH_KEY?.trim() || '').length === 32 &&
        bytes.encode(env.NEWEBPAY_HASH_IV?.trim() || '').length === 16;
      return Response.json({ service: 'goddog', runtime: 'cloudflare-workers', paymentBindingsReady }, {
        headers: { 'Cache-Control': 'no-store' },
      });
    }
    return env.ASSETS.fetch(request);
  },
};
