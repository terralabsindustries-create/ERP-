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

export type ShareOutcome = "file" | "link" | "cancelled";

/**
 * Share an invoice from the invoice screens.
 *
 * Where the browser can hand a file to another app (phones, some desktops) the PDF
 * itself goes to the share sheet and the user picks WhatsApp and the recipient.
 * Everywhere else, or if the browser refuses, WhatsApp opens with the signed link.
 * The link is created first: the server refuses drafts and cancelled invoices there,
 * so neither can be shared as a file either.
 */
export async function shareInvoice(
  createLink: () => Promise<InvoiceShareLink>,
  getPdf: () => Promise<{ blob: Blob; filename: string }>,
): Promise<ShareOutcome> {
  const link = await createLink();
  if (typeof navigator !== "undefined" && typeof navigator.share === "function" && typeof navigator.canShare === "function") {
    try {
      const { blob } = await getPdf();
      const number = link.invoiceNumber || "invoice";
      const name = (link.invoiceNumber ? `Invoice_${link.invoiceNumber}` : "Invoice").replace(/[^\w.-]+/g, "_") + ".pdf";
      const file = new File([blob], name, { type: "application/pdf" });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: `Invoice ${number}`, text: shareMessage(number) });
        return "file";
      }
    } catch (error) {
      // The user closed the share sheet: nothing more to do.
      if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
      // Anything else (no file support, the click expired while the PDF was made): use the link.
    }
  }
  window.location.assign(invoiceWhatsAppUrl(link));
  return "link";
}
