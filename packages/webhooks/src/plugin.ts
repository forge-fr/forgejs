import {
  createToken,
  definePlugin,
  type ForgePlugin,
  type PluginContext,
} from '@forge-fr/core';
import {
  createWebhookDispatcher,
  type WebhookDispatcher,
  type WebhookDispatcherOptions,
} from './dispatcher.js';
import {
  createMemoryWebhookIdempotencyStore,
  type MemoryWebhookIdempotencyStoreOptions,
  type WebhookIdempotencyStore,
} from './idempotency.js';

export const WebhookTokens = Object.freeze({
  dispatcher: createToken<WebhookDispatcher>('WebhookDispatcher'),
  idempotencyStore: createToken<WebhookIdempotencyStore>('WebhookIdempotencyStore'),
});

export interface WebhooksPluginConfig {
  readonly dispatcher?: WebhookDispatcherOptions;
  readonly idempotencyStore?: WebhookIdempotencyStore;
  readonly memoryIdempotencyOptions?: MemoryWebhookIdempotencyStoreOptions;
}

export interface WebhooksPluginOptions extends WebhooksPluginConfig {
  readonly name?: string;
  readonly version?: string;
  readonly forgeVersion?: string;
}

export function createWebhooksPlugin(
  options: WebhooksPluginOptions = {},
): ForgePlugin<WebhooksPluginConfig, WebhooksPluginConfig> {
  return definePlugin<WebhooksPluginConfig, WebhooksPluginConfig>({
    name: options.name ?? '@forge-fr/webhooks',
    version: options.version ?? '1.0.0',
    forgeVersion: options.forgeVersion ?? '^1.0.0',
    capabilities: ['di:register'],

    register(
      ctx: PluginContext<WebhooksPluginConfig>,
      rawConfig: WebhooksPluginConfig | undefined,
    ): void {
      const config: WebhooksPluginConfig = { ...options, ...(rawConfig ?? {}) };
      const dispatcher = createWebhookDispatcher(config.dispatcher);
      const idempotencyStore =
        config.idempotencyStore ??
        createMemoryWebhookIdempotencyStore(config.memoryIdempotencyOptions);

      ctx.registerProvider(
        { token: WebhookTokens.dispatcher, useValue: dispatcher },
        { export: true },
      );
      ctx.registerProvider(
        { token: WebhookTokens.idempotencyStore, useValue: idempotencyStore },
        { export: true },
      );
    },
  });
}
