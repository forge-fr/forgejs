import { createKernel, createToken, defineModule } from '@forge-fr/core';
import { defineConfig } from '@forge-fr/config';
import { createHttpApp, type ForgeHttpApp } from '@forge-fr/http';
import { createOpenApiPlugin } from '@forge-fr/openapi';
import { createSecurityHeadersMiddleware, createCorsMiddleware } from '@forge-fr/security';
import { validatedHandler } from '@forge-fr/validation';
import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
});

export interface TaskRecord {
  readonly id: string;
  readonly title: string;
  readonly completed: boolean;
  readonly createdAt: string;
}

export interface TaskStore {
  list(): readonly TaskRecord[];
  create(title: string): TaskRecord;
  toggle(id: string): TaskRecord | null;
}

export const TaskStoreToken = createToken<TaskStore>('TaskStore');

function createInMemoryTaskStore(): TaskStore {
  const tasks: TaskRecord[] = [
    {
      id: 'task_1',
      title: 'Deploy ForgeJS API container',
      completed: false,
      createdAt: new Date().toISOString(),
    },
  ];

  return {
    list: () => [...tasks],
    create(title: string) {
      const task: TaskRecord = {
        id: `task_${crypto.randomUUID().slice(0, 8)}`,
        title,
        completed: false,
        createdAt: new Date().toISOString(),
      };
      tasks.push(task);
      return task;
    },
    toggle(id: string) {
      const idx = tasks.findIndex((t) => t.id === id);
      if (idx === -1) return null;
      const current = tasks[idx]!;
      const updated: TaskRecord = { ...current, completed: !current.completed };
      tasks[idx] = updated;
      return updated;
    },
  };
}

export async function buildNodeDockerApp(env: Record<string, string | undefined> = process.env) {
  const config = defineConfig({ schema: envSchema, env });
  const app: ForgeHttpApp = createHttpApp();

  app.use(createSecurityHeadersMiddleware());
  app.use(
    createCorsMiddleware({
      origin: [config.CORS_ORIGIN],
      methods: ['GET', 'POST', 'PATCH', 'OPTIONS'],
    }),
  );

  const TasksModule = defineModule({
    name: 'tasks',
    providers: [{ token: TaskStoreToken, useFactory: () => createInMemoryTaskStore() }],
    exports: [TaskStoreToken],
  });

  const kernel = createKernel({
    modules: [TasksModule],
    plugins: [
      createOpenApiPlugin({
        app,
        title: 'ForgeJS Node Docker API',
        version: '1.0.0',
      }),
    ],
  });

  await kernel.start();
  const store = kernel.container.resolve(TaskStoreToken);

  app.get('/healthz', (ctx) => ctx.json({ status: 'ok', runtime: 'node' }));
  app.get('/readyz', async (ctx) => {
    const health = await kernel.health.runAll();
    return ctx.json(health, { status: health.status === 'ok' ? 200 : 503 });
  });

  app.get('/api/tasks', (ctx) => ctx.json({ tasks: store.list() }));

  app.post(
    '/api/tasks',
    validatedHandler(
      { body: z.object({ title: z.string().min(2).max(160) }) },
      (ctx, { body }) => ctx.json({ task: store.create(body.title) }, { status: 201 }),
    ),
  );

  app.patch(
    '/api/tasks/:id/toggle',
    validatedHandler({ params: z.object({ id: z.string().min(1) }) }, (ctx, { params }) => {
      const updated = store.toggle(params.id);
      if (!updated) {
        return ctx.json({ error: { code: 'NOT_FOUND', message: 'Task not found' } }, { status: 404 });
      }
      return ctx.json({ task: updated });
    }),
  );

  return { app, kernel, config };
}
