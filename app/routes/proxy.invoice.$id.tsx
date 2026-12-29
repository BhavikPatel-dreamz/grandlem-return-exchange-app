import type { LoaderFunctionArgs } from "react-router";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { authenticate } = await import("../shopify.server");
  const { commercialInvoiceResponse } = await import("../services/commercial-invoice.server");
  await authenticate.public.appProxy(request);
  const url = new URL(request.url);
  return commercialInvoiceResponse(params.id || "", url.searchParams.get("t"), url.searchParams.get("shop") || undefined);
};
