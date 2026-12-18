import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const envPort = Number(process.env.PORT);
const nginxPort = Number(process.env.NGINX_PORT);
const defaultPort = Number(process.env.DEFAULT_APP_PORT) || 3000;
const PORT = envPort && envPort !== nginxPort ? envPort : defaultPort;
const HOST = '0.0.0.0';

const PUBLIC_FILES = new Map([
  ['/', 'index.html'],
  ['/index.html', 'index.html'],
  ['/evaluation', 'ប្រព័ន្ធវាយតម្លៃស្តង់ដាសាលាបឋមសិក្សាគំរូ ២០២៦.html'],
  ['/ប្រព័ន្ធវាយតម្លៃស្តង់ដាសាលាបឋមសិក្សាគំរូ ២០២៦.html', 'ប្រព័ន្ធវាយតម្លៃស្តង់ដាសាលាបឋមសិក្សាគំរូ ២០២៦.html'],
  ['/report-1-1', 'report 1.1.html'],
  ['/report 1.1.html', 'report 1.1.html'],
  ['/report-2-1-2-2', 'report 2.1 & 2.2.html'],
  ['/report 2.1 & 2.2.html', 'report 2.1 & 2.2.html'],
  ['/verification-1-1.pdf', 'ឯកសារផ្ទៀងផ្ទាត់សម្រាប់ ១.១.pdf'],
  ['/ឯកសារផ្ទៀងផ្ទាត់សម្រាប់ ១.១.pdf', 'ឯកសារផ្ទៀងផ្ទាត់សម្រាប់ ១.១.pdf'],
]);

app.disable('x-powered-by');

app.get('/favicon.ico', (_req, res) => {
  res.status(204).end();
});

app.get('*', (req, res, next) => {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(req.path);
  } catch {
    res.status(400).send('Bad Request');
    return;
  }

  const filename = PUBLIC_FILES.get(decodedPath);
  if (!filename) {
    res.status(404).send('Not Found');
    return;
  }

  res.sendFile(filename, { root: path.resolve(__dirname) }, (err) => {
    if (!err) return;
    if (err.code === 'ECONNABORTED' || err.code === 'EPIPE' || err.code === 'ECONNRESET') {
      return;
    }
    if (!res.headersSent) {
      next(err);
    }
  });
});

app.use((err, _req, res, _next) => {
  console.error('Request error:', err.message);
  if (!res.headersSent) {
    res.status(err.statusCode || 500).send('Internal Server Error');
  }
});

const server = app.listen(PORT, HOST, () => {
  console.log(`Server listening on http://localhost:${PORT} (${HOST}:${PORT})`);
});

server.on('error', (err) => {
  console.error(`Server failed to start on ${HOST}:${PORT}:`, err.message);
  process.exit(1);
});

function shutdown(signal) {
  console.log(`Received ${signal}, shutting down...`);
  server.close(() => process.exit(0));
  if (typeof server.closeAllConnections === 'function') {
    server.closeAllConnections();
  }
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
