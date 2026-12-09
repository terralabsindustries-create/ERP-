/** A signed link to one invoice's PDF, created by POST /invoices/:id/share-link. */
export interface InvoiceShareLink {
  url: string;
  invoiceNumber?: string;
  expiresAt?: string;
}

/** The text that goes with the link. */
export const shareMessage = (invoiceNumber: string) => `Here is invoice ${invoiceNumber}.`;

/** Opens WhatsApp's contact picker with this invoice's PDF link ready to send. */
export function invoiceWhatsAppUrl(link: InvoiceShareLink): string {
  const number = link.invoiceNumber || "invoice";
  return `https://wa.me/?text=${encodeURIComponent(`${shareMessage(number)} ${link.url}`)}`;
}
