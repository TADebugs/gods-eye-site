import { defineConfig, loadEnv } from 'vite';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

// The glTF characters are served from public/ under a 7-day cache (vercel.json),
// so their URLs carry a hash of their bytes (models.js): a changed model is a
// new URL, an unchanged one stays cached.
function modelVersions() {
  const out = {};
  for (const name of ['angel', 'fox']) {
    try {
      out[name] = createHash('sha256').update(readFileSync(resolve(import.meta.dirname, `public/assets/models/${name}.glb`))).digest('hex').slice(0, 10);
    } catch { /* missing: the loader falls back to the procedural mesh */ }
  }
  return out;
}

// In dev, serve /api/god from api/god.ts so the page talks to the same handler Vercel runs.
function devApi() {
  return {
    name: 'dev-api',
    configureServer(server) {
      server.middlewares.use('/api/god', async (req, res) => {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const mod = await server.ssrLoadModule('/api/god.ts');
        const request = new Request('http://localhost/api/god', { method: req.method, headers: { 'content-type': 'application/json', 'x-real-ip': '127.0.0.1' }, body: req.method === 'POST' ? Buffer.concat(chunks) : undefined });
        const response = await mod.POST(request);
        res.statusCode = response.status;
        response.headers.forEach((v, k) => res.setHeader(k, v));
        res.end(await response.text());
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  Object.assign(process.env, loadEnv(mode, process.cwd(), ''));
  return {
    plugins: [devApi()],
    define: { __MODEL_V__: JSON.stringify(modelVersions()) },
    build: {
      rollupOptions: {
        input: { index: resolve(import.meta.dirname, 'index.html'), play: resolve(import.meta.dirname, 'play.html') },
      },
    },
  };
});
