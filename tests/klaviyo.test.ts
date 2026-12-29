import { afterEach, describe, expect, it, vi } from "vitest";
import { sendKlaviyoEvent } from "../app/services/klaviyo.server";

const originalKey = process.env.KLAVIYO_PRIVATE_API_KEY;
const originalFetch = globalThis.fetch;

afterEach(() => {
  if (originalKey === undefined) delete process.env.KLAVIYO_PRIVATE_API_KEY;
  else process.env.KLAVIYO_PRIVATE_API_KEY = originalKey;
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe("sendKlaviyoEvent", () => {
  it("posts a return event with the properties used by the Klaviyo templates", async () => {
    process.env.KLAVIYO_PRIVATE_API_KEY = "pk_test";
    const fetchMock = vi.fn(async () => new Response(null, { status: 202 }));
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await sendKlaviyoEvent("shop.example", "approved_with_invoice", "customer@example.com", {
      customerName: "Emma Andersson",
      orderNumber: "#1021",
      requestNumber: "GLM-1021",
      items: "Linen Shirt (M)",
      labelLink: "https://example.com/label.pdf",
      invoiceLink: "https://example.com/invoice.html",
      trackingLink: "https://example.com/tracking",
    });

    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith("https://a.klaviyo.com/api/events", expect.objectContaining({
      method: "POST",
      headers: expect.objectContaining({
        Authorization: "Klaviyo-API-Key pk_test",
        revision: "2026-10-15",
      }),
    }));

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(String(init.body));
    expect(body.data.attributes.metric.data.attributes.name).toBe("Grandlem Return Label With Commercial Invoice");
    expect(body.data.attributes.profile.data.attributes.email).toBe("customer@example.com");
    expect(body.data.attributes.properties).toMatchObject({
      order_number: "#1021",
      returned_items: "Linen Shirt (M)",
      label_url: "https://example.com/label.pdf",
      invoice_url: "https://example.com/invoice.html",
      tracking_url: "https://example.com/tracking",
      include_invoice: "true",
    });
  });

  it("returns the Klaviyo error without exposing the API key", async () => {
    process.env.KLAVIYO_PRIVATE_API_KEY = "pk_test";
    globalThis.fetch = vi.fn(async () => new Response(
      JSON.stringify({ errors: [{ detail: "Invalid private key" }] }),
      { status: 401, headers: { "Content-Type": "application/json" } },
    )) as typeof fetch;

    await expect(sendKlaviyoEvent("shop.example", "received", "customer@example.com", {}))
      .resolves.toEqual({ ok: false, error: "Invalid private key" });
  });
});
