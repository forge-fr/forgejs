/**
 * Shared structural contracts for ForgeJS Realtime Pub/Sub adapters,
 * distributed cluster presence stores, and `RealtimeHub`.
 *
 * Kept in a dedicated leaf module to preserve an acyclic internal dependency
 * graph inside `@forge-fr/http`.
 */

export interface RealtimePubSubEnvelope {
  readonly originNodeId: string;
  readonly room: string;
  readonly payload: string;
  readonly isBinaryBase64?: boolean;
  readonly event?: string;
  readonly id?: string;
  readonly excludeIds?: readonly string[];
  readonly timestamp: number;
}

export type RealtimePubSubListener = (envelope: RealtimePubSubEnvelope) => void | Promise<void>;

export interface RealtimePubSubAdapter {
  readonly name: string;
  publish(channel: string, envelope: RealtimePubSubEnvelope): Promise<void> | void;
  subscribe(
    channel: string,
    listener: RealtimePubSubListener,
  ): Promise<() => Promise<void> | void> | (() => Promise<void> | void);
  close?(): Promise<void> | void;
}

export interface RealtimePresenceEntry<
  TMetadata extends Record<string, unknown> = Record<string, unknown>,
> {
  readonly connectionId: string;
  readonly room: string;
  readonly transport: 'websocket' | 'sse';
  readonly joinedAt: number;
  readonly updatedAt: number;
  /** Owning node ID when tracking presence across multi-node clusters. */
  readonly nodeId?: string;
  readonly metadata: Readonly<TMetadata>;
}
