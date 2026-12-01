import type { LoaderFunctionArgs } from "react-router";
import { redirect } from "react-router";
import prisma from "../db.server";
import { isHttpUrl, pdfBase64From, verifyLabelLinkSignature } from "../services/label-link.server";

// GET /label/:returnRequestId?t=<signature>
// Serves a return label PDF stored in the database. Public (customers open it
// from emails), so it only answers with a valid signature for that request.
export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const id = params.id || "";
  const signature = new URL(request.url).searchParams.get("t");
  if (!id || !verifyLabelLinkSignature(id, signature)) {
    throw new Response("Not found", { status: 404 });
  }

  const label = await prisma.returnLabel.findUnique({
    where: { returnRequestId: id },
    select: { labelPdf: true, labelUrl: true, status: true, trackingNumber: true },
  });
  if (!label || label.status === "voided") throw new Response("Not found", { status: 404 });

  // Older rows keep the base64 file in labelUrl.
  const pdf = label.labelPdf || pdfBase64From(label.labelUrl);
  if (!pdf) {
    if (label.labelUrl && isHttpUrl(label.labelUrl)) return redirect(label.labelUrl);
    throw new Response("Not found", { status: 404 });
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
};
