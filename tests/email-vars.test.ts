import { describe, expect, it } from "vitest";
import { renderTemplate } from "../app/services/email-layout";

describe("renderTemplate", () => {
  const vars = {
    customerName: "bhavik patel",
    orderNumber: "#GLM42029",
    requestNumber: "GLM-1002",
    items: "Brown Ribbed Socks",
    storeName: "Grand Le Mar",
    supportEmail: "support@example.com",
    returnsUrl: "https://shop.example/apps/returns",
    labelLink: "https://shop.example/label.pdf",
    trackingLink: "https://track.example/1",
    paymentLink: "https://pay.example/1",
  };

  it("fills every snake_case name the template editor offers", () => {
    const tpl = [
      "{{customer_name}}", "{{first_name}}", "{{order_number}}", "{{request_number}}",
      "{{items}}", "{{return_items}}", "{{returned_items}}", "{{company_name}}", "{{support_email}}",
      "{{returns_url}}", "{{label_link}}", "{{tracking_link}}", "{{payment_link}}",
    ].join("|");
    expect(renderTemplate(tpl, vars)).toBe([
      "bhavik patel", "bhavik", "GLM42029", "GLM-1002",
      "Brown Ribbed Socks", "Brown Ribbed Socks", "Brown Ribbed Socks", "Grand Le Mar", "support@example.com",
      "https://shop.example/apps/returns", "https://shop.example/label.pdf", "https://track.example/1", "https://pay.example/1",
    ].join("|"));
  });

  it("keeps camelCase names working", () => {
    expect(renderTemplate("Hi {{customerName}}, {{items}}", vars)).toBe("Hi bhavik patel, Brown Ribbed Socks");
  });
});
