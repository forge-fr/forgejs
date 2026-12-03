import { attachProcessShutdown, createNodeAdapter } from '@forge-fr/node';
import { buildNodeDockerApp } from './app.js';

const { app, kernel, config } = await buildNodeDockerApp(process.env);
const adapter = createNodeAdapter();
const address = await adapter.listen(app, { host: config.HOST, port: config.PORT });

console.log(`ForgeJS Node Docker API listening at http://${address.host}:${address.port}`);

attachProcessShutdown({
  async close() {
    await adapter.close();
    await kernel.dispose();
  },
});
