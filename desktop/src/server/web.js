'use strict';
// Web entry used by the Docker image and the appliance image.
// Listens on all interfaces; the first person to open it creates the owner account.
const path = require('path');
const { createServer } = require('./server');

const port = Number(process.env.PORT || 8740);
const host = process.env.HOST || '0.0.0.0';
const dataDir = process.env.DATA_DIR || path.join(process.cwd(), 'data');
const app = createServer({ mode: 'web', dataDir, secureCookies: process.env.SECURE_COOKIES === '1', version: process.env.APP_VERSION || require('../../package.json').version });
app.server.listen(port, host, () => console.log(`Material AWS Nuke is listening on http://${host}:${port}`));
process.on('SIGTERM', () => { for (const { run } of app.runs.values()) if (run.status === 'running') run.stop(); app.server.close(() => process.exit(0)); });
