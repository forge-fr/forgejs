import {
  createToken,
  definePlugin,
  type ForgePlugin,
  type PluginContext,
} from '@forge-fr/core';
import { createMailer, type Mailer, type MailerOptions } from './mailer.js';
import { createMemoryMailTransport } from './transports.js';
import type { MailTransport } from './types.js';

export const MailTokens = Object.freeze({
  mailer: createToken<Mailer>('Mailer'),
  transport: createToken<MailTransport>('MailTransport'),
});

export interface MailPluginConfig extends Omit<MailerOptions, 'transport'> {
  readonly transport?: MailTransport;
}

export interface MailPluginOptions extends MailPluginConfig {
  readonly name?: string;
  readonly version?: string;
  readonly forgeVersion?: string;
}

export function createMailPlugin(
  options: MailPluginOptions = {},
): ForgePlugin<MailPluginConfig, MailPluginConfig> {
  let activeMailer: Mailer | null = null;

  return definePlugin<MailPluginConfig, MailPluginConfig>({
    name: options.name ?? '@forge-fr/mail',
    version: options.version ?? '1.0.0',
    forgeVersion: options.forgeVersion ?? '^1.0.0',
    capabilities: ['di:register'],

    register(
      ctx: PluginContext<MailPluginConfig>,
      rawConfig: MailPluginConfig | undefined,
    ): void {
      const config: MailPluginConfig = { ...options, ...(rawConfig ?? {}) };
      const transport = config.transport ?? createMemoryMailTransport();
      const mailer = createMailer({
        ...config,
        transport,
      });
      activeMailer = mailer;

      ctx.registerProvider(
        { token: MailTokens.transport, useValue: transport },
        { export: true },
      );
      ctx.registerProvider(
        { token: MailTokens.mailer, useValue: mailer },
        { export: true },
      );
    },

    async onShutdown(): Promise<void> {
      if (activeMailer) {
        await activeMailer.close();
        activeMailer = null;
      }
    },
  });
}
