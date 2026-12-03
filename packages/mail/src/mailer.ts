import { htmlToPlainText, type MailTemplate } from './templates.js';
import {
  MailValidationError,
  type MailAddressInput,
  type MailAddressObject,
  type MailAttachment,
  type MailMessage,
  type MailSendResult,
  type MailTransport,
  type NormalizedMailAttachment,
  type NormalizedMailMessage,
} from './types.js';

const utf8Encoder = new TextEncoder();
const CRLF_OR_CTL_RE = /[\r\n\0]/;
const EMAIL_RE = /^[^\s@<>",;:]+@[^\s@<>",;:]+\.[^\s@<>",;:]{2,}$/;
const HEADER_NAME_RE = /^[A-Za-z0-9-]+$/;

function assertNoHeaderInjection(value: string, field: string): void {
  if (CRLF_OR_CTL_RE.test(value)) {
    throw new MailValidationError(
      `Invalid control characters (CR/LF/NUL) detected in mail field "${field}"`,
      { field },
    );
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

export function normalizeMailAddress(input: MailAddressInput, field: string): MailAddressObject {
  if (typeof input === 'string') {
    const trimmed = input.trim();
    assertNoHeaderInjection(trimmed, field);
    const angleMatch = /^(.*?)<([^<>]+)>$/.exec(trimmed);
    if (angleMatch) {
      const rawName = (angleMatch[1] ?? '').trim().replace(/^"(.*)"$/, '$1').trim();
      const email = (angleMatch[2] ?? '').trim();
      if (!EMAIL_RE.test(email)) {
        throw new MailValidationError(`Invalid email address in "${field}": "${email}"`, { field });
      }
      return rawName ? { name: rawName, email } : { email };
    }
    if (!EMAIL_RE.test(trimmed)) {
      throw new MailValidationError(`Invalid email address in "${field}": "${trimmed}"`, { field });
    }
    return { email: trimmed };
  }

  const email = input.email.trim();
  assertNoHeaderInjection(email, `${field}.email`);
  if (!EMAIL_RE.test(email)) {
    throw new MailValidationError(`Invalid email address in "${field}": "${email}"`, { field });
  }
  if (input.name !== undefined) {
    const name = input.name.trim();
    assertNoHeaderInjection(name, `${field}.name`);
    return name ? { name, email } : { email };
  }
  return { email };
}

function normalizeAddressList(
  input: MailAddressInput | readonly MailAddressInput[] | undefined,
  field: string,
): readonly MailAddressObject[] {
  if (input === undefined) return [];
  const items = Array.isArray(input) ? input : [input];
  return items.map((item) => normalizeMailAddress(item, field));
}

function normalizeAttachments(
  attachments: readonly MailAttachment[] | undefined,
): readonly NormalizedMailAttachment[] {
  if (!attachments || attachments.length === 0) return [];
  return attachments.map((att, index) => {
    const filename = att.filename.trim();
    if (!filename || CRLF_OR_CTL_RE.test(filename) || filename.includes('/') || filename.includes('\\')) {
      throw new MailValidationError(`Invalid attachment filename at index ${index}`, { index });
    }
    const contentType = (att.contentType ?? 'application/octet-stream').trim();
    assertNoHeaderInjection(contentType, `attachments[${index}].contentType`);
    const contentBytes =
      typeof att.content === 'string' ? utf8Encoder.encode(att.content) : att.content;
    const contentBase64 = bytesToBase64(contentBytes);
    if (att.contentId !== undefined) {
      assertNoHeaderInjection(att.contentId, `attachments[${index}].contentId`);
    }
    return {
      filename,
      contentBytes,
      contentBase64,
      contentType,
      ...(att.contentId !== undefined ? { contentId: att.contentId } : {}),
    };
  });
}

export interface MailerOptions {
  readonly transport: MailTransport;
  readonly defaultFrom?: MailAddressInput;
  readonly defaultReplyTo?: MailAddressInput;
  readonly defaultHeaders?: Readonly<Record<string, string>>;
  readonly onSent?: (result: MailSendResult, message: NormalizedMailMessage) => Promise<void> | void;
  readonly onError?: (error: unknown, message: NormalizedMailMessage) => Promise<void> | void;
}

export interface SendTemplateMessageOptions<TProps>
  extends Omit<MailMessage, 'subject' | 'html' | 'text'> {
  readonly template: MailTemplate<TProps>;
  readonly props: TProps;
}

export interface Mailer {
  readonly transportName: string;
  send(message: MailMessage): Promise<MailSendResult>;
  sendTemplate<TProps>(options: SendTemplateMessageOptions<TProps>): Promise<MailSendResult>;
  sendBatch(messages: readonly MailMessage[]): Promise<readonly MailSendResult[]>;
  close(): Promise<void>;
}

/**
 * Creates a security-hardened ForgeJS transactional `Mailer` backed by any
 * Edge-native `MailTransport`.
 */
export function createMailer(options: MailerOptions): Mailer {
  const defaultFrom =
    options.defaultFrom !== undefined
      ? normalizeMailAddress(options.defaultFrom, 'defaultFrom')
      : undefined;
  const defaultReplyTo =
    options.defaultReplyTo !== undefined
      ? normalizeMailAddress(options.defaultReplyTo, 'defaultReplyTo')
      : undefined;

  function normalizeMessage(message: MailMessage): NormalizedMailMessage {
    const from =
      message.from !== undefined ? normalizeMailAddress(message.from, 'from') : defaultFrom;
    if (!from) {
      throw new MailValidationError(
        'Missing "from" address (set message.from or configure mailer defaultFrom)',
        { field: 'from' },
      );
    }

    const to = normalizeAddressList(message.to, 'to');
    if (to.length === 0) {
      throw new MailValidationError('At least one "to" recipient is required', { field: 'to' });
    }
    const cc = normalizeAddressList(message.cc, 'cc');
    const bcc = normalizeAddressList(message.bcc, 'bcc');
    const replyTo =
      message.replyTo !== undefined
        ? normalizeMailAddress(message.replyTo, 'replyTo')
        : defaultReplyTo;

    const subject = message.subject.trim();
    if (!subject) {
      throw new MailValidationError('Email "subject" must not be empty', { field: 'subject' });
    }
    assertNoHeaderInjection(subject, 'subject');

    if (!message.html && !message.text) {
      throw new MailValidationError('Email must include either "html" or "text" content', {
        field: 'html',
      });
    }

    const mergedHeaders: Record<string, string> = {};
    for (const source of [options.defaultHeaders, message.headers]) {
      if (!source) continue;
      for (const [k, v] of Object.entries(source)) {
        const key = k.trim();
        if (!HEADER_NAME_RE.test(key)) {
          throw new MailValidationError(`Invalid custom mail header name "${k}"`, { header: k });
        }
        assertNoHeaderInjection(v, `headers.${key}`);
        mergedHeaders[key] = v;
      }
    }

    const tags: Record<string, string> = {};
    if (message.tags) {
      for (const [k, v] of Object.entries(message.tags)) {
        assertNoHeaderInjection(k, 'tags');
        assertNoHeaderInjection(v, `tags.${k}`);
        tags[k] = v;
      }
    }

    const text =
      message.text !== undefined
        ? message.text
        : htmlToPlainText(message.html ?? '');

    const attachments = normalizeAttachments(message.attachments);

    if (message.idempotencyKey !== undefined) {
      assertNoHeaderInjection(message.idempotencyKey, 'idempotencyKey');
    }

    return {
      from,
      to,
      cc,
      bcc,
      ...(replyTo !== undefined ? { replyTo } : {}),
      subject,
      ...(message.html !== undefined ? { html: message.html } : {}),
      text,
      headers: Object.freeze(mergedHeaders),
      tags: Object.freeze(tags),
      attachments,
      ...(message.idempotencyKey !== undefined ? { idempotencyKey: message.idempotencyKey } : {}),
    };
  }

  async function send(message: MailMessage): Promise<MailSendResult> {
    const normalized = normalizeMessage(message);
    try {
      const result = await options.transport.send(normalized);
      if (options.onSent) {
        await options.onSent(result, normalized);
      }
      return result;
    } catch (error) {
      if (options.onError) {
        await options.onError(error, normalized);
      }
      throw error;
    }
  }

  async function sendTemplate<TProps>(
    input: SendTemplateMessageOptions<TProps>,
  ): Promise<MailSendResult> {
    const rendered = input.template.render(input.props);
    const { template: _template, props: _props, ...rest } = input;
    return send({
      ...rest,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    });
  }

  async function sendBatch(messages: readonly MailMessage[]): Promise<readonly MailSendResult[]> {
    return Promise.all(messages.map((msg) => send(msg)));
  }

  async function close(): Promise<void> {
    await options.transport.close?.();
  }

  return {
    transportName: options.transport.name,
    send,
    sendTemplate,
    sendBatch,
    close,
  };
}
