import { ForgeError } from '@forge-fr/core';

export type MailErrorCode = 'MAIL_VALIDATION_ERROR' | 'MAIL_TRANSPORT_ERROR';

export class MailValidationError extends ForgeError {
  public constructor(message: string, details?: Record<string, unknown>) {
    super(message, {
      code: 'MAIL_VALIDATION_ERROR',
      statusCode: 400,
      expose: true,
      ...(details !== undefined ? { details } : {}),
    });
    this.name = 'MailValidationError';
  }
}

export class MailTransportError extends ForgeError {
  public readonly provider: string;
  public readonly responseStatus?: number;

  public constructor(
    provider: string,
    message: string,
    options?: {
      readonly responseStatus?: number;
      readonly cause?: unknown;
    },
  ) {
    super(message, {
      code: 'MAIL_TRANSPORT_ERROR',
      statusCode: 502,
      expose: false,
      details: {
        provider,
        ...(options?.responseStatus !== undefined
          ? { responseStatus: options.responseStatus }
          : {}),
      },
      ...(options?.cause !== undefined ? { cause: options.cause } : {}),
    });
    this.name = 'MailTransportError';
    this.provider = provider;
    if (options?.responseStatus !== undefined) {
      this.responseStatus = options.responseStatus;
    }
  }
}

export interface MailAddressObject {
  readonly email: string;
  readonly name?: string;
}

export type MailAddressInput = string | MailAddressObject;

export interface MailAttachment {
  readonly filename: string;
  readonly content: string | Uint8Array;
  readonly contentType?: string;
  readonly contentId?: string;
}

export interface MailMessage {
  readonly from?: MailAddressInput;
  readonly to: MailAddressInput | readonly MailAddressInput[];
  readonly cc?: MailAddressInput | readonly MailAddressInput[];
  readonly bcc?: MailAddressInput | readonly MailAddressInput[];
  readonly replyTo?: MailAddressInput;
  readonly subject: string;
  readonly html?: string;
  readonly text?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly tags?: Readonly<Record<string, string>>;
  readonly attachments?: readonly MailAttachment[];
  readonly idempotencyKey?: string;
}

export interface NormalizedMailAttachment {
  readonly filename: string;
  readonly contentBase64: string;
  readonly contentBytes: Uint8Array;
  readonly contentType: string;
  readonly contentId?: string;
}

export interface NormalizedMailMessage {
  readonly from: MailAddressObject;
  readonly to: readonly MailAddressObject[];
  readonly cc: readonly MailAddressObject[];
  readonly bcc: readonly MailAddressObject[];
  readonly replyTo?: MailAddressObject;
  readonly subject: string;
  readonly html?: string;
  readonly text: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly tags: Readonly<Record<string, string>>;
  readonly attachments: readonly NormalizedMailAttachment[];
  readonly idempotencyKey?: string;
}

export interface MailSendResult {
  readonly id: string;
  readonly provider: string;
  readonly accepted: readonly string[];
  readonly rejected: readonly string[];
  readonly sentAt: number;
}

export interface MailTransport {
  readonly name: string;
  send(message: NormalizedMailMessage): Promise<MailSendResult>;
  close?(): Promise<void> | void;
}
