import { ForgeHttpError } from '@forge-fr/http';

export type WebhookErrorCode =
  | 'WEBHOOK_INVALID_SIGNATURE'
  | 'WEBHOOK_MISSING_HEADER'
  | 'WEBHOOK_TIMESTAMP_EXPIRED'
  | 'WEBHOOK_REPLAY_DETECTED'
  | 'WEBHOOK_INVALID_PAYLOAD'
  | 'WEBHOOK_DELIVERY_FAILED'
  | 'WEBHOOK_TARGET_BLOCKED';

export class WebhookVerificationError extends ForgeHttpError {
  public constructor(
    message: string,
    code: WebhookErrorCode = 'WEBHOOK_INVALID_SIGNATURE',
    statusCode = 401,
    details?: Record<string, unknown>,
  ) {
    super(message, {
      code,
      statusCode,
      expose: true,
      ...(details !== undefined ? { details } : {}),
    });
    this.name = 'WebhookVerificationError';
  }
}

export class WebhookReplayError extends WebhookVerificationError {
  public readonly deliveryId: string;

  public constructor(deliveryId: string, message = `Duplicate webhook delivery "${deliveryId}"`) {
    super(message, 'WEBHOOK_REPLAY_DETECTED', 409, { deliveryId });
    this.name = 'WebhookReplayError';
    this.deliveryId = deliveryId;
  }
}

export class WebhookDeliveryError extends ForgeHttpError {
  public readonly url: string;
  public readonly attempts: number;
  public readonly responseStatus?: number;

  public constructor(
    url: string,
    attempts: number,
    message: string,
    options?: {
      readonly code?: WebhookErrorCode;
      readonly responseStatus?: number;
      readonly cause?: unknown;
    },
  ) {
    super(message, {
      code: options?.code ?? 'WEBHOOK_DELIVERY_FAILED',
      statusCode: options?.code === 'WEBHOOK_TARGET_BLOCKED' ? 403 : 502,
      expose: false,
      details: {
        url,
        attempts,
        ...(options?.responseStatus !== undefined ? { responseStatus: options.responseStatus } : {}),
      },
      ...(options?.cause !== undefined ? { cause: options.cause } : {}),
    });
    this.name = 'WebhookDeliveryError';
    this.url = url;
    this.attempts = attempts;
    if (options?.responseStatus !== undefined) {
      this.responseStatus = options.responseStatus;
    }
  }
}
