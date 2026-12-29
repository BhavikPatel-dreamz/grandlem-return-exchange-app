import type { LoaderFunctionArgs } from "react-router";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { commercialInvoiceResponse } = await import("../services/commercial-invoice.server");
  return commercialInvoiceResponse(params.id || "", new URL(request.url).searchParams.get("t"));
};
