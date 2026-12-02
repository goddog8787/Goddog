export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname === '/worker-health' && request.method === 'GET') {
      return Response.json({ service: 'goddog', runtime: 'cloudflare-workers' }, {
        headers: { 'Cache-Control': 'no-store' },
      });
    }
    return env.ASSETS.fetch(request);
  },
};
