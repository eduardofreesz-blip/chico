import * as dotenv from 'dotenv';
import { createServer } from 'http';

dotenv.config();

const PORT = Number(process.env.PORT || 3101);
const APP_NAME = process.env.APP_NAME || 'base-api';
const APP_ENV = process.env.APP_ENV || 'dev';

const server = createServer((req, res) => {
  if (!req.url) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'missing_url' }));
    return;
  }

  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      app: APP_NAME,
      env: APP_ENV,
      uptime: process.uptime(),
      now: new Date().toISOString(),
    }));
    return;
  }

  if (req.url === '/status') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      app: APP_NAME,
      env: APP_ENV,
      routes: ['/health', '/status'],
    }));
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: false, error: 'not_found' }));
});

server.listen(PORT, () => {
  console.log(`[${APP_NAME}] online em http://127.0.0.1:${PORT}`);
});

