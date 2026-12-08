/**
 * Share an invoice from a phone (or any browser).
 *
 * What is shared is a link that opens that one invoice's PDF without an ERP
 * login (server: POST /invoices/:id/share-link, signed, expires). It is never
 * the address of the app: the page's own URL is a dashboard behind a login,
 * which is what the browser's own Share button hands over.
 *
 *   1. a phone's share sheet (navigator.share) with the invoice link;
 *   2. else the link is copied, to paste into WhatsApp / SMS / mail.
 *
 * Call it directly from a click handler: share sheets need that gesture.
 */
export interface InvoiceShareLink {
  url: string;
  invoiceNumber?: string;
  expiresAt?: string;
}

export type ShareOutcome = "shared" | "copied" | "cancelled";

type ShareNav = Pick<Navigator, "share"> & Partial<Pick<Navigator, "canShare" | "clipboard">>;

/** The text that goes with the link. */
export const shareMessage = (invoiceNumber: string, customerName?: string) =>
  `${customerName ? `Hello ${customerName}, here` : "Here"} is invoice ${invoiceNumber}.`;

export async function shareInvoiceLink(
  link: InvoiceShareLink,
  { customerName, nav = navigator }: { customerName?: string; nav?: Partial<ShareNav> } = {}
): Promise<ShareOutcome> {
  const number = link.invoiceNumber || "invoice";
  const payload = { title: `Invoice ${number}`, text: shareMessage(number, customerName), url: link.url };
  if (typeof nav.share === "function" && (typeof nav.canShare !== "function" || nav.canShare(payload))) {
    try {
      await nav.share(payload);
      return "shared";
    } catch (error) {
      // Closing the share sheet is not a failure.
      if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
      // Any other refusal falls through to copying the link.
    }
  }
  if (nav.clipboard?.writeText) {
    await nav.clipboard.writeText(`${payload.text} ${link.url}`);
    return "copied";
  }
  throw new Error("This browser cannot share or copy the link. Download the PDF and send it instead.");
}
