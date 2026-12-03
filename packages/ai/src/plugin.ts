import {
  createToken,
  definePlugin,
  type ForgePlugin,
  type PluginContext,
} from '@forge-fr/core';
import type { AiStreamLifecycleHooks } from './types.js';

export interface AiStreamDefaults extends AiStreamLifecycleHooks {
  readonly defaultHeartbeatMs?: number;
  readonly defaultMaxToolSteps?: number;
}

export const AiTokens = Object.freeze({
  streamDefaults: createToken<AiStreamDefaults>('AiStreamDefaults'),
});

export interface AiPluginOptions extends AiStreamDefaults {
  readonly name?: string;
  readonly version?: string;
  readonly forgeVersion?: string;
}

export function createAiPlugin(
  options: AiPluginOptions = {},
): ForgePlugin<AiStreamDefaults, AiStreamDefaults> {
  return definePlugin<AiStreamDefaults, AiStreamDefaults>({
    name: options.name ?? '@forge-fr/ai',
    version: options.version ?? '1.0.0',
    forgeVersion: options.forgeVersion ?? '^1.0.0',
    capabilities: ['di:register'],

    register(
      ctx: PluginContext<AiStreamDefaults>,
      rawConfig: AiStreamDefaults | undefined,
    ): void {
      const merged: AiStreamDefaults = { ...options, ...(rawConfig ?? {}) };
      const defaults: AiStreamDefaults = {
        defaultHeartbeatMs: merged.defaultHeartbeatMs ?? 15_000,
        defaultMaxToolSteps: merged.defaultMaxToolSteps ?? 5,
        ...(merged.onStart ? { onStart: merged.onStart } : {}),
        ...(merged.onFinish ? { onFinish: merged.onFinish } : {}),
        ...(merged.onError ? { onError: merged.onError } : {}),
      };

      ctx.registerProvider(
        { token: AiTokens.streamDefaults, useValue: defaults },
        { export: true },
      );
    },
  });
}
