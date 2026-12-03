import { attachProcessShutdown, createNodeAdapter } from '@forge-fr/node';
import { createRealtimeClusterApp } from './app.js';

const nodeId = process.env['NODE_ID'] ?? `node-${crypto.randomUUID().slice(0, 6)}`;
const port = Number(process.env['PORT'] ?? 3000);
const host = process.env['HOST'] ?? '0.0.0.0';

const { app, hub } = createRealtimeClusterApp({ nodeId });
const adapter = createNodeAdapter();
const address = await adapter.listen(app, { host, port });

console.log(`ForgeJS Realtime Node (${hub.nodeId}) listening at http://${address.host}:${address.port}`);

attachProcessShutdown({
  async close() {
    await hub.closeAll();
    await adapter.close();
  },
});
