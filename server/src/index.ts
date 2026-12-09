import cors from 'cors';
import express from 'express';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DB_PATH, migrate } from './db/index.js';
import { caseRouter } from './routes/cases.js';
import { dashboardRouter } from './routes/dashboard.js';
import { ingestRouter } from './routes/ingest.js';
import { liveRouter } from './routes/live.js';
import { startSimulator } from './domain/simulator.js';
import { runEngine } from './domain/rules.js';
import { sweepSla } from './domain/cases.js';

mkdirSync(dirname(DB_PATH), { recursive: true });
migrate();

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

app.get('/api/health', (_req, res) => res.json({ ok: true, db: DB_PATH }));

app.use('/api/ingest', ingestRouter);
app.use('/api/cases', caseRouter);
app.use('/api/dashboard', dashboardRouter);
app.use('/api/live', liveRouter);

app.post('/api/engine/run', (_req, res) => res.json(runEngine()));
app.post('/api/engine/sla-sweep', (_req, res) => res.json(sweepSla()));

/**
 * Single-process deployment. When the client has been built, the API serves it
 * too — one systemd unit on one VM inside the national data centre, rather than
 * a separate web tier to procure, patch and explain.
 */
const clientDist = resolve(dirname(fileURLToPath(import.meta.url)), '../../client/dist');
if (existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get(/^\/(?!api).*/, (_req, res) => res.sendFile(join(clientDist, 'index.html')));
  console.log(`serving client from ${clientDist}`);
}

const port = Number(process.env.PORT ?? 4000);
app.listen(port, () => {
  console.log(`BCRS API listening on :${port}`);
  if (process.env.BCRS_LIVE_SIM === '1') {
    try {
      startSimulator();
      console.log('live traffic simulator running (BCRS_LIVE_SIM=1)');
    } catch (e) {
      console.warn(`simulator not started: ${(e as Error).message}`);
    }
  }
});
