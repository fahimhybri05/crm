import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { onShutdown } from './shutdown.js';

const config = loadConfig();
const app = await createApp(config);
onShutdown(() => app.close());
await app.nest.listen(config.port, config.host);
