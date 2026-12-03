export {
  MailTransportError,
  MailValidationError,
  type MailAddressInput,
  type MailAddressObject,
  type MailAttachment,
  type MailErrorCode,
  type MailMessage,
  type MailSendResult,
  type MailTransport,
  type NormalizedMailAttachment,
  type NormalizedMailMessage,
} from './types.js';

export {
  defineMailTemplate,
  escapeHtml,
  htmlToPlainText,
  renderTransactionalLayout,
  sanitizeMailUrl,
  type DefineMailTemplateOptions,
  type MailTemplate,
  type MailTemplateHelpers,
  type RenderedMailContent,
  type TransactionalLayoutOptions,
} from './templates.js';

export {
  createConsoleMailTransport,
  createFallbackMailTransport,
  createMailgunMailTransport,
  createMemoryMailTransport,
  createPostmarkMailTransport,
  createResendMailTransport,
  createSendGridMailTransport,
  formatMailAddress,
  type ConsoleMailTransportOptions,
  type FallbackMailTransportOptions,
  type MailgunMailTransportOptions,
  type MemoryMailRecord,
  type MemoryMailTransport,
  type PostmarkMailTransportOptions,
  type ResendMailTransportOptions,
  type SendGridMailTransportOptions,
} from './transports.js';

export {
  createMailer,
  normalizeMailAddress,
  type Mailer,
  type MailerOptions,
  type SendTemplateMessageOptions,
} from './mailer.js';

export {
  MailTokens,
  createMailPlugin,
  type MailPluginConfig,
  type MailPluginOptions,
} from './plugin.js';
