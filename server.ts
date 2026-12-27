import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createApiRouter, awardTopReferrersVip, reconcileUrlImportJobsOnBoot } from './server/api.ts';
import { getDb } from './server/db.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  // Initialize SQLite database & Local Storage directory before accepting traffic
  const db = getDb();

  // Referral leaderboard reward: keep the current top-10 referrers topped up to
  // ~1 year of VIP. Runs once at boot and then once a day — there's no separate
  // job scheduler in this deployment, so a daily in-process interval is what we have.
  awardTopReferrersVip(db);
  setInterval(() => awardTopReferrersVip(db), 24 * 60 * 60 * 1000);

  // Any "upload from link" job still marked in-progress from before this boot was killed
  // mid-flight by the restart itself (e.g. a redeploy) — report it as failed right away.
  reconcileUrlImportJobsOnBoot(db);

  const app = express();
  app.set('trust proxy', 1);

  // JSON parsing for standard API routes (binary upload routes register express.raw per-route)
  app.use(express.json({ limit: '10mb' }));

  // Mount DisCloud REST API v1 + Direct Asset /files/* routes
  app.use(createApiRouter());

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { index: false }));
    app.use((req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/files/')) {
        next();
        return;
      }
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`DisCloud server listening on http://0.0.0.0:${PORT}`);
  });
  server.requestTimeout = 300_000;
  server.headersTimeout = 60_000;
}

startServer().catch((err) => {
  console.error('Failed to start DisCloud server:', err);
  process.exit(1);
});
