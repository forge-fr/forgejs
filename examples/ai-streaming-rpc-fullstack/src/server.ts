import { attachProcessShutdown, createNodeAdapter } from '@forge-fr/node';
import { createAiRpcApp } from './app.js';

const app = createAiRpcApp();
const adapter = createNodeAdapter();
const address = await adapter.listen(app.app, {
  host: process.env['HOST'] ?? '0.0.0.0',
  port: Number(process.env['PORT'] ?? 3000),
});

console.log(`ForgeJS AI Streaming & RPC API listening at http://${address.host}:${address.port}`);

attachProcessShutdown({
  async close() {
    await adapter.close();
  },
});
