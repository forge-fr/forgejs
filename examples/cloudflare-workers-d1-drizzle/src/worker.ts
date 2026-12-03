import { createCloudflareWorkerHandler } from '@forge-fr/edge';
import { createWorkerApp, type WorkerBindings } from './app.js';

export default {
  async fetch(
    request: Request,
    env: WorkerBindings,
    ctx: { waitUntil(promise: Promise<unknown>): void; passThroughOnException?(): void },
  ): Promise<Response> {
    const app = createWorkerApp(env);
    const worker = createCloudflareWorkerHandler(app);
    return worker.fetch(request, env, ctx);
  },
};
