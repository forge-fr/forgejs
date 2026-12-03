export interface RenderedMailContent {
  readonly subject: string;
  readonly html: string;
  readonly text: string;
}

export interface MailTemplate<TProps> {
  readonly name: string;
  render(props: TProps): RenderedMailContent;
}

export interface DefineMailTemplateOptions<TProps> {
  readonly name: string;
  readonly subject: (props: TProps) => string;
  readonly html: (props: TProps, helpers: MailTemplateHelpers) => string;
  readonly text?: (props: TProps) => string;
}

export interface MailTemplateHelpers {
  readonly escapeHtml: typeof escapeHtml;
  readonly safeUrl: typeof sanitizeMailUrl;
}

export interface TransactionalLayoutOptions {
  readonly brandName: string;
  readonly heading: string;
  readonly previewText?: string;
  readonly bodyHtml: string;
  readonly cta?: {
    readonly label: string;
    readonly url: string;
  };
  readonly footerText?: string;
  readonly accentColor?: string;
}

const HTML_ESCAPE_MAP: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(input: string): string {
  return input.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

/**
 * Allows only `https:`, `http:`, and `mailto:` links inside rendered transactional
 * email templates to prevent `javascript:` / `data:` injection.
 */
export function sanitizeMailUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'https:' ||
      parsed.protocol === 'http:' ||
      parsed.protocol === 'mailto:'
    ) {
      return parsed.toString();
    }
    return '#';
  } catch {
    return '#';
  }
}

/**
 * Produces a clean plain-text email fallback from HTML markup when `text` is omitted.
 */
export function htmlToPlainText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h1|h2|h3|h4|h5|h6|li|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function defineMailTemplate<TProps>(
  options: DefineMailTemplateOptions<TProps>,
): MailTemplate<TProps> {
  const helpers: MailTemplateHelpers = {
    escapeHtml,
    safeUrl: sanitizeMailUrl,
  };

  return {
    name: options.name,
    render(props: TProps): RenderedMailContent {
      const subject = options.subject(props);
      const html = options.html(props, helpers);
      const text = options.text ? options.text(props) : htmlToPlainText(html);
      return { subject, html, text };
    },
  };
}

/**
 * Renders an email-client-safe responsive table layout with auto-escaped brand,
 * heading, CTA button, and footer copy.
 */
export function renderTransactionalLayout(options: TransactionalLayoutOptions): string {
  const accent = /^#[0-9a-f]{3,8}$/i.test(options.accentColor ?? '')
    ? options.accentColor!
    : '#2563eb';
  const brand = escapeHtml(options.brandName);
  const heading = escapeHtml(options.heading);
  const preview = options.previewText
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(options.previewText)}</div>`
    : '';
  const ctaBlock = options.cta
    ? `<p style="margin:24px 0;"><a href="${escapeHtml(sanitizeMailUrl(options.cta.url))}" style="display:inline-block;padding:12px 20px;background:${accent};color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">${escapeHtml(options.cta.label)}</a></p>`
    : '';
  const footer = options.footerText
    ? `<p style="margin:24px 0 0;font-size:12px;color:#64748b;">${escapeHtml(options.footerText)}</p>`
    : '';

  return [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>',
    '<body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;color:#0f172a;">',
    preview,
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;padding:28px;">',
    `<tr><td><p style="margin:0 0 12px;font-size:13px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:${accent};">${brand}</p>`,
    `<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:#0f172a;">${heading}</h1>`,
    `<div style="font-size:15px;line-height:1.6;color:#334155;">${options.bodyHtml}</div>`,
    ctaBlock,
    footer,
    '</td></tr></table></body></html>',
  ].join('');
}
