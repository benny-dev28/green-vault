import { loadConfig } from './config.js';
import { createApp } from './app.js';

let config;
try { config = loadConfig(); } catch (e) { console.error(e.message); process.exit(1); }
const s = await createApp(config);
const server = s.app.listen(config.port, () => console.log(`${config.appName} is running at ${config.appUrl} (files: ${config.storage})`));
server.requestTimeout = 0; // large upload parts on slow connections
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { server.close(); s.close().finally(() => process.exit(0)); });
