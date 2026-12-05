// Vite viewer configuration (tetta).
// Allow the repository root to read ../SPEC.md and ../engine/trajectory.mjs.
// Serve factory/logs/timeline.log at /timeline.log; the dashboard polls once per second.
import { defineConfig } from 'vite';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const TIMELINE = fileURLToPath(new URL('../factory/logs/timeline.log', import.meta.url));

function serveTimeline() {
  const handler = async (req, res, next) => {
    if (!req.url?.startsWith('/timeline.log')) return next();
    try {
      const text = await readFile(TIMELINE, 'utf8');
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(text);
    } catch {
      res.statusCode = 404;
      res.end('');
    }
  };
  return {
    name: 'kuro-timeline-log',
    configureServer(server) { server.middlewares.use(handler); },
    configurePreviewServer(server) { server.middlewares.use(handler); },
  };
}

export default defineConfig({
  plugins: [serveTimeline()],
  server: { fs: { allow: ['..'] } },
  build: { target: 'es2022' },
});
