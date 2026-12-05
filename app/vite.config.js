// ビューアの Vite 設定（てった）
// - ../SPEC.md と ../engine/trajectory.mjs を読むため、リポジトリ直下まで fs.allow を広げる
// - 工場の稼働ログ factory/logs/timeline.log を /timeline.log で配る（ダッシュボードが1秒ごとに読む）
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
