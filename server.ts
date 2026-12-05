import http from 'node:http';
import path from 'node:path';
import express from 'express';

const PORT = 3000;
const HOST = '0.0.0.0';
const ROOT_DIR = process.cwd();

async function createApp() {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/meeting/config', (_req, res) => {
    res.json({
      livekitConfigured: false,
      livekitUrl: null,
      maxRecommendedP2P: 999999,
      engine: 'webrtc-mesh'
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: {
        middlewareMode: { server: httpServer },
        hmr: { server: httpServer }
      },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, HOST, () => {
    console.log(`AttendMark server listening on http://${HOST}:${PORT}`);
  });
}

void createApp();
