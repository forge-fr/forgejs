import {
  MailTransportError,
  type MailAddressObject,
  type MailSendResult,
  type MailTransport,
  type NormalizedMailMessage,
} from './types.js';

export function formatMailAddress(address: MailAddressObject): string {
  if (!address.name) {
    return address.email;
  }
  const safeName = address.name.replace(/"/g, '\\"');
  return `"${safeName}" <${address.email}>`;
}

export interface MemoryMailRecord {
  readonly id: string;
  readonly message: NormalizedMailMessage;
  readonly sentAt: number;
}

export interface MemoryMailTransport extends MailTransport {
  getSent(): readonly MemoryMailRecord[];
  findByRecipient(email: string): readonly MemoryMailRecord[];
  clear(): void;
}

export function createMemoryMailTransport(options: { readonly now?: () => number } = {}): MemoryMailTransport {
  const now = options.now ?? Date.now;
  const sent: MemoryMailRecord[] = [];

  return {
    name: 'memory',
    async send(message: NormalizedMailMessage): Promise<MailSendResult> {
      const id = `mem_${crypto.randomUUID().replace(/-/g, '')}`;
      const sentAt = now();
      sent.push({ id, message, sentAt });
      return {
        id,
        provider: 'memory',
        accepted: [
          ...message.to.map((a) => a.email),
          ...message.cc.map((a) => a.email),
          ...message.bcc.map((a) => a.email),
        ],
        rejected: [],
        sentAt,
      };
    },
    getSent(): readonly MemoryMailRecord[] {
      return [...sent];
    },
    findByRecipient(email: string): readonly MemoryMailRecord[] {
      const target = email.trim().toLowerCase();
      return sent.filter(
        (rec) =>
          rec.message.to.some((a) => a.email.toLowerCase() === target) ||
          rec.message.cc.some((a) => a.email.toLowerCase() === target) ||
          rec.message.bcc.some((a) => a.email.toLowerCase() === target),
      );
    },
    clear(): void {
      sent.length = 0;
    },
  };
}

export interface ConsoleMailTransportOptions {
  readonly log?: (line: string) => void;
  readonly now?: () => number;
}

export function createConsoleMailTransport(
  options: ConsoleMailTransportOptions = {},
): MailTransport {
  const log = options.log ?? ((line: string) => console.info(line));
  const now = options.now ?? Date.now;

  return {
    name: 'console',
    async send(message: NormalizedMailMessage): Promise<MailSendResult> {
      const id = `console_${crypto.randomUUID().replace(/-/g, '')}`;
      const sentAt = now();
      log(
        `[forge:mail] id=${id} from=${formatMailAddress(message.from)} to=${message.to.map(formatMailAddress).join(', ')} subject=${JSON.stringify(message.subject)}`,
      );
      return {
        id,
        provider: 'console',
        accepted: message.to.map((a) => a.email),
        rejected: [],
        sentAt,
      };
    },
  };
}

async function readErrorBody(res: Response): Promise<string> {
  try {
    const text = await res.text();
    return text.slice(0, 500);
  } catch {
    return res.statusText;
  }
}

export interface ResendMailTransportOptions {
  readonly apiKey: string;
  readonly baseUrl?: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly now?: () => number;
}

export function createResendMailTransport(options: ResendMailTransportOptions): MailTransport {
  const baseUrl = (options.baseUrl ?? 'https://api.resend.com').replace(/\/+$/, '');
  const fetchFn = options.fetch ?? globalThis.fetch;
  const now = options.now ?? Date.now;

  return {
    name: 'resend',
    async send(message: NormalizedMailMessage): Promise<MailSendResult> {
      const headers: Record<string, string> = {
        authorization: `Bearer ${options.apiKey}`,
        'content-type': 'application/json; charset=utf-8',
      };
      if (message.idempotencyKey) {
        headers['idempotency-key'] = message.idempotencyKey;
      }

      const payload: Record<string, unknown> = {
        from: formatMailAddress(message.from),
        to: message.to.map(formatMailAddress),
        subject: message.subject,
        text: message.text,
      };
      if (message.html) payload['html'] = message.html;
      if (message.cc.length > 0) payload['cc'] = message.cc.map(formatMailAddress);
      if (message.bcc.length > 0) payload['bcc'] = message.bcc.map(formatMailAddress);
      if (message.replyTo) payload['reply_to'] = formatMailAddress(message.replyTo);
      if (Object.keys(message.headers).length > 0) payload['headers'] = message.headers;
      if (Object.keys(message.tags).length > 0) {
        payload['tags'] = Object.entries(message.tags).map(([name, value]) => ({ name, value }));
      }
      if (message.attachments.length > 0) {
        payload['attachments'] = message.attachments.map((att) => ({
          filename: att.filename,
          content: att.contentBase64,
          content_type: att.contentType,
        }));
      }

      const res = await fetchFn(`${baseUrl}/emails`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const detail = await readErrorBody(res);
        throw new MailTransportError(
          'resend',
          `Resend API rejected email (${res.status}): ${detail}`,
          { responseStatus: res.status },
        );
      }

      const json = (await res.json().catch(() => ({}))) as { id?: string };
      return {
        id: json.id ?? `resend_${crypto.randomUUID()}`,
        provider: 'resend',
        accepted: message.to.map((a) => a.email),
        rejected: [],
        sentAt: now(),
      };
    },
  };
}

export interface PostmarkMailTransportOptions {
  readonly serverToken: string;
  readonly messageStream?: string;
  readonly baseUrl?: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly now?: () => number;
}

export function createPostmarkMailTransport(options: PostmarkMailTransportOptions): MailTransport {
  const baseUrl = (options.baseUrl ?? 'https://api.postmarkapp.com').replace(/\/+$/, '');
  const fetchFn = options.fetch ?? globalThis.fetch;
  const now = options.now ?? Date.now;

  return {
    name: 'postmark',
    async send(message: NormalizedMailMessage): Promise<MailSendResult> {
      const payload: Record<string, unknown> = {
        From: formatMailAddress(message.from),
        To: message.to.map(formatMailAddress).join(', '),
        Subject: message.subject,
        TextBody: message.text,
        MessageStream: options.messageStream ?? 'outbound',
      };
      if (message.html) payload['HtmlBody'] = message.html;
      if (message.cc.length > 0) payload['Cc'] = message.cc.map(formatMailAddress).join(', ');
      if (message.bcc.length > 0) payload['Bcc'] = message.bcc.map(formatMailAddress).join(', ');
      if (message.replyTo) payload['ReplyTo'] = formatMailAddress(message.replyTo);
      if (Object.keys(message.headers).length > 0) {
        payload['Headers'] = Object.entries(message.headers).map(([Name, Value]) => ({ Name, Value }));
      }
      if (message.attachments.length > 0) {
        payload['Attachments'] = message.attachments.map((att) => ({
          Name: att.filename,
          Content: att.contentBase64,
          ContentType: att.contentType,
          ...(att.contentId ? { ContentID: att.contentId } : {}),
        }));
      }

      const res = await fetchFn(`${baseUrl}/email`, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json; charset=utf-8',
          'x-postmark-server-token': options.serverToken,
        },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const detail = await readErrorBody(res);
        throw new MailTransportError(
          'postmark',
          `Postmark API rejected email (${res.status}): ${detail}`,
          { responseStatus: res.status },
        );
      }

      const json = (await res.json().catch(() => ({}))) as { MessageID?: string };
      return {
        id: json.MessageID ?? `postmark_${crypto.randomUUID()}`,
        provider: 'postmark',
        accepted: message.to.map((a) => a.email),
        rejected: [],
        sentAt: now(),
      };
    },
  };
}

export interface SendGridMailTransportOptions {
  readonly apiKey: string;
  readonly baseUrl?: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly now?: () => number;
}

export function createSendGridMailTransport(options: SendGridMailTransportOptions): MailTransport {
  const baseUrl = (options.baseUrl ?? 'https://api.sendgrid.com').replace(/\/+$/, '');
  const fetchFn = options.fetch ?? globalThis.fetch;
  const now = options.now ?? Date.now;

  return {
    name: 'sendgrid',
    async send(message: NormalizedMailMessage): Promise<MailSendResult> {
      const personalization: Record<string, unknown> = {
        to: message.to.map((a) => ({ email: a.email, ...(a.name ? { name: a.name } : {}) })),
      };
      if (message.cc.length > 0) {
        personalization['cc'] = message.cc.map((a) => ({
          email: a.email,
          ...(a.name ? { name: a.name } : {}),
        }));
      }
      if (message.bcc.length > 0) {
        personalization['bcc'] = message.bcc.map((a) => ({
          email: a.email,
          ...(a.name ? { name: a.name } : {}),
        }));
      }

      const content: Array<{ type: string; value: string }> = [
        { type: 'text/plain', value: message.text },
      ];
      if (message.html) {
        content.push({ type: 'text/html', value: message.html });
      }

      const payload: Record<string, unknown> = {
        personalizations: [personalization],
        from: { email: message.from.email, ...(message.from.name ? { name: message.from.name } : {}) },
        subject: message.subject,
        content,
      };
      if (message.replyTo) {
        payload['reply_to'] = {
          email: message.replyTo.email,
          ...(message.replyTo.name ? { name: message.replyTo.name } : {}),
        };
      }
      if (Object.keys(message.headers).length > 0) payload['headers'] = message.headers;
      if (message.attachments.length > 0) {
        payload['attachments'] = message.attachments.map((att) => ({
          filename: att.filename,
          content: att.contentBase64,
          type: att.contentType,
          ...(att.contentId ? { content_id: att.contentId } : {}),
        }));
      }

      const res = await fetchFn(`${baseUrl}/v3/mail/send`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${options.apiKey}`,
          'content-type': 'application/json; charset=utf-8',
        },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const detail = await readErrorBody(res);
        throw new MailTransportError(
          'sendgrid',
          `SendGrid API rejected email (${res.status}): ${detail}`,
          { responseStatus: res.status },
        );
      }

      return {
        id: res.headers.get('x-message-id') ?? `sendgrid_${crypto.randomUUID()}`,
        provider: 'sendgrid',
        accepted: message.to.map((a) => a.email),
        rejected: [],
        sentAt: now(),
      };
    },
  };
}

export interface MailgunMailTransportOptions {
  readonly apiKey: string;
  readonly domain: string;
  readonly region?: 'us' | 'eu';
  readonly baseUrl?: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly now?: () => number;
}

export function createMailgunMailTransport(options: MailgunMailTransportOptions): MailTransport {
  const defaultBase =
    options.region === 'eu' ? 'https://api.eu.mailgun.net' : 'https://api.mailgun.net';
  const baseUrl = (options.baseUrl ?? defaultBase).replace(/\/+$/, '');
  const fetchFn = options.fetch ?? globalThis.fetch;
  const now = options.now ?? Date.now;
  const basicAuth = btoa(`api:${options.apiKey}`);

  return {
    name: 'mailgun',
    async send(message: NormalizedMailMessage): Promise<MailSendResult> {
      const form = new FormData();
      form.append('from', formatMailAddress(message.from));
      for (const to of message.to) form.append('to', formatMailAddress(to));
      for (const cc of message.cc) form.append('cc', formatMailAddress(cc));
      for (const bcc of message.bcc) form.append('bcc', formatMailAddress(bcc));
      form.append('subject', message.subject);
      form.append('text', message.text);
      if (message.html) form.append('html', message.html);
      if (message.replyTo) form.append('h:Reply-To', formatMailAddress(message.replyTo));
      for (const [k, v] of Object.entries(message.headers)) {
        form.append(`h:${k}`, v);
      }
      for (const att of message.attachments) {
        const bytes = new Uint8Array(att.contentBytes.byteLength);
        bytes.set(att.contentBytes);
        form.append('attachment', new Blob([bytes.buffer], { type: att.contentType }), att.filename);
      }

      const res = await fetchFn(`${baseUrl}/v3/${encodeURIComponent(options.domain)}/messages`, {
        method: 'POST',
        headers: {
          authorization: `Basic ${basicAuth}`,
        },
        body: form,
      });

      if (!res.ok) {
        const detail = await readErrorBody(res);
        throw new MailTransportError(
          'mailgun',
          `Mailgun API rejected email (${res.status}): ${detail}`,
          { responseStatus: res.status },
        );
      }

      const json = (await res.json().catch(() => ({}))) as { id?: string };
      return {
        id: json.id ?? `mailgun_${crypto.randomUUID()}`,
        provider: 'mailgun',
        accepted: message.to.map((a) => a.email),
        rejected: [],
        sentAt: now(),
      };
    },
  };
}

export interface FallbackMailTransportOptions {
  readonly transports: readonly MailTransport[];
  readonly onFailover?: (error: unknown, failedTransport: string, nextTransport: string) => void;
}

/**
 * Wraps multiple `MailTransport` providers in priority order; automatically fails over
 * to the next provider if the primary transport throws an error.
 */
export function createFallbackMailTransport(
  options: FallbackMailTransportOptions,
): MailTransport {
  if (options.transports.length === 0) {
    throw new MailTransportError('fallback', 'createFallbackMailTransport requires at least one transport');
  }

  return {
    name: `fallback(${options.transports.map((t) => t.name).join(',')})`,
    async send(message: NormalizedMailMessage): Promise<MailSendResult> {
      let lastError: unknown;
      for (let i = 0; i < options.transports.length; i++) {
        const transport = options.transports[i]!;
        try {
          return await transport.send(message);
        } catch (err) {
          lastError = err;
          const next = options.transports[i + 1];
          if (next) {
            options.onFailover?.(err, transport.name, next.name);
          }
        }
      }
      throw lastError instanceof Error
        ? lastError
        : new MailTransportError('fallback', 'All configured mail transports failed', {
            cause: lastError,
          });
    },
    async close(): Promise<void> {
      await Promise.all(options.transports.map((t) => t.close?.()));
    },
  };
}
