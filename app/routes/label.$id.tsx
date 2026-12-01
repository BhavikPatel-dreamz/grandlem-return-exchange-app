import type { LoaderFunctionArgs } from "react-router";

// GET /label/:returnRequestId?t=<signature>
// Direct app-domain fallback for a label link. Customer links use the
// storefront proxy (/apps/returns/label/:id, see proxy.label.$id.tsx).
export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { labelPdfResponse } = await import("../services/label-download.server");
  return labelPdfResponse(params.id || "", new URL(request.url).searchParams.get("t"));
};
