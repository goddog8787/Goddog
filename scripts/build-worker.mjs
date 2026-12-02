import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

// Express and body-parser need their Node entry points, including iconv's streams.
await build({
  entryPoints: ['cloudflare/storefront.mjs'],
  outfile: 'build/worker.mjs',
  format: 'esm',
  platform: 'node',
  target: 'es2022',
  bundle: true,
  minify: true,
  external: ['cloudflare:*'],
  alias: { depd: 'depd/lib/browser/index.js', '@google/genai': '@google/genai/web' },
  plugins: [{
    name: 'worker-firestore',
    setup(builder) {
      builder.onResolve({ filter: /^\.\/src\/server\/firebaseServices$/ }, () => ({ path: new URL('../cloudflare/firebase.mjs', import.meta.url).pathname }));
    },
  }],
  define: {
    'workerPublicConfig': JSON.stringify(JSON.parse(readFileSync('firebase-applet-config.json','utf8')), (key, value) => (
      ['', 'apiKey', 'appId', 'projectId', 'authDomain', 'storageBucket', 'firestoreDatabaseId', 'messagingSenderId', 'measurementId', 'oAuthClientId', 'recaptchaSiteKey'].includes(key) ? value : undefined
    )),
    'process.env.RENDER_GIT_COMMIT': JSON.stringify(process.env.WORKERS_CI_COMMIT_SHA || ''),
    'process.env.GODDOG_RUNTIME': '"worker"',
    'process.env.NODE_ENV': '"production"',
  },
  banner: { js: "const __dirname = '/bundle'; import { createRequire } from 'node:module'; const require = createRequire('file:///bundle/worker.mjs');" },
});
