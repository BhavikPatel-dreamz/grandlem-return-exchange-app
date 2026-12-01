import { redirect } from "react-router";
import prisma from "../db.server";
import { isHttpUrl, pdfBase64From, verifyLabelLinkSignature } from "./label-link.server";

/**
 * Response for a signed label link: the stored PDF, or a redirect to the
 * carrier's own label URL. 404 for a bad signature, another shop's label
 * (when `shop` is given) or a voided label.
 */
export async function labelPdfResponse(returnRequestId: string, signature: string | null, shop?: string): Promise<Response> {
  if (!returnRequestId || !verifyLabelLinkSignature(returnRequestId, signature)) {
    return new Response("Not found", { status: 404 });
  }
  const label = await prisma.returnLabel.findUnique({
    where: { returnRequestId },
    select: { labelPdf: true, labelUrl: true, status: true, trackingNumber: true, returnRequest: { select: { shop: true } } },
  });
  if (!label || label.status === "voided") return new Response("Not found", { status: 404 });
  if (shop && label.returnRequest.shop !== shop) return new Response("Not found", { status: 404 });

  // Older rows keep the base64 file in labelUrl.
  const pdf = label.labelPdf || pdfBase64From(label.labelUrl);
  if (!pdf) {
    if (label.labelUrl && isHttpUrl(label.labelUrl) && !label.labelUrl.includes("/label/")) return redirect(label.labelUrl);
    return new Response("Not found", { status: 404 });
  }

  const bytes = Buffer.from(pdf, "base64");
  const fileName = `return-label${label.trackingNumber ? `-${label.trackingNumber}` : ""}.pdf`;
  return new Response(bytes, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${fileName}"`,
      "Content-Length": String(bytes.length),
      "Cache-Control": "private, max-age=300",
      "X-Robots-Tag": "noindex",
    },
  });
}
