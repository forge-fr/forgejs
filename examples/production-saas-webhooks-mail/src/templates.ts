import { defineMailTemplate, renderTransactionalLayout } from '@forge-fr/mail';

export interface InvoicePaidTemplateProps {
  readonly customerName: string;
  readonly invoiceId: string;
  readonly amountFormatted: string;
  readonly receiptUrl: string;
}

export const invoicePaidTemplate = defineMailTemplate<InvoicePaidTemplateProps>({
  name: 'invoice-paid',
  subject: ({ invoiceId }) => `Payment receipt for invoice ${invoiceId}`,
  html: ({ customerName, invoiceId, amountFormatted, receiptUrl }, { escapeHtml, safeUrl }) =>
    renderTransactionalLayout({
      brandName: 'ForgeJS SaaS Billing',
      heading: `Thanks for your payment, ${customerName}`,
      previewText: `Invoice ${invoiceId} (${amountFormatted}) is now paid.`,
      bodyHtml: `<p>Your payment of <strong>${escapeHtml(amountFormatted)}</strong> for invoice <code>${escapeHtml(invoiceId)}</code> has been received.</p>`,
      cta: { label: 'View Invoice Receipt', url: safeUrl(receiptUrl) },
      footerText: 'Sent via ForgeJS @forge-fr/mail with automatic provider failover.',
    }),
});
