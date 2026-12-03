import {
  createDurableObjectRoomHandler,
  type DurableObjectRoomHandler,
  type DurableObjectRoomMemberAttachment,
  type DurableObjectStateLike,
  type DurableObjectWebSocketLike,
} from '@forge-fr/http/realtime';

export interface ChatRoomEnv {
  readonly ROOM_SHARED_SECRET?: string;
}

/**
 * Cloudflare Workers Durable Object class backed by ForgeJS's Hibernation
 * WebSocket room coordinator (`createDurableObjectRoomHandler`).
 */
export class ChatRoomDurableObject {
  private readonly handler: DurableObjectRoomHandler;

  public constructor(state: DurableObjectStateLike, env: ChatRoomEnv) {
    this.handler = createDurableObjectRoomHandler({
      state,
      ...(env.ROOM_SHARED_SECRET ? { authSecret: env.ROOM_SHARED_SECRET } : {}),
    });
  }

  public acceptSocket(
    ws: DurableObjectWebSocketLike,
    attachment: DurableObjectRoomMemberAttachment,
  ): void {
    this.handler.acceptSocket(ws, attachment);
  }

  public fetch(request: Request): Promise<Response> {
    return this.handler.fetch(request);
  }

  public webSocketClose(ws: DurableObjectWebSocketLike): void {
    this.handler.removeSocket(ws);
  }

  public socketCount(room?: string): number {
    return this.handler.socketCount(room);
  }
}
