import type { LoaderFunctionArgs } from "react-router";

// Storefront: https://{store}/apps/returns/label/:returnRequestId?t=<signature>
// Shopify's app proxy forwards it here as /proxy/label/:id with its own signed
// params. Both Shopify's signature and the label signature must be valid.
export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { authenticate } = await import("../shopify.server");
  const { labelPdfResponse } = await import("../services/label-download.server");
  await authenticate.public.appProxy(request);
  const url = new URL(request.url);
  return labelPdfResponse(params.id || "", url.searchParams.get("t"), url.searchParams.get("shop") || undefined);
};
