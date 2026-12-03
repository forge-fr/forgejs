import { createCloudflareWorkerHandler } from '@forge-fr/edge';
import { createAiRpcApp } from './app.js';

const app = createAiRpcApp();
export default createCloudflareWorkerHandler(app.app);
