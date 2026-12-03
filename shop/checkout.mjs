import { randomUUID } from "node:crypto";
import { postcodeFrom, priceCart, ShopError, subtotalOf } from "./catalog.mjs";

export const shopOrigin = "https://loja.mangue.com.br";
const shippingSandbox = "https://sandbox.melhorenvio.com.br/api/v2/me/shipment/calculate";
const paymentsApi = "https://api.mercadopago.com";
const testReference = /^mangue-teste-[0-9a-f-]{36}$/;

async function providerRequest(url, token, provider, options = {}) {
  try {
    const result = await fetch(url, {
      ...options,
      headers: {
        Accept: "application/json",
        Authorization: "Bearer " + token,
        ...options.headers,
      },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!result.ok) throw new Error("HTTP " + result.status);
    return await result.json();
  } catch (error) {
    console.warn("[mangue] " + provider + " indisponível", error.name);
    throw new ShopError(502, provider + " indisponível no momento. Tente novamente.");
  }
}

export async function shippingQuotes(lines, destination) {
  const token = process.env.MANGUE_MELHOR_ENVIO_TEST_TOKEN;
  if (!token) {
    const weight = lines.reduce((total, { product, quantity }) => total + product.weightGrams * quantity, 0);
    const base = 1590 + Math.ceil(weight / 500) * 350;
    return {
      source: "demo",
      options: [
        { id: "economico", label: "Entrega econômica", priceCents: base, days: 6 },
        { id: "expresso", label: "Entrega expressa", priceCents: base + 1400, days: 3 },
      ],
    };
  }

  const origin = process.env.MANGUE_ORIGIN_CEP?.replace("-", "");
  if (!origin || !/^\d{8}$/.test(origin)) {
    throw new ShopError(503, "O CEP de origem do Melhor Envio ainda precisa ser configurado.");
  }
  const result = await providerRequest(shippingSandbox, token, "Melhor Envio", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": "Loja MANGUE (manguesurf@gmail.com)",
    },
    body: JSON.stringify({
      from: { postal_code: origin },
      to: { postal_code: destination },
      products: lines.map(({ product, size, quantity }) => ({
        id: product.id + (size ? "/" + size : ""),
        width: product.widthCm,
        height: product.heightCm,
        length: product.lengthCm,
        weight: product.weightGrams / 1000,
        insurance_value: product.priceCents / 100,
        quantity,
      })),
      options: { receipt: false, own_hand: false },
    }),
  });

  if (!Array.isArray(result)) throw new ShopError(502, "Cotação do Melhor Envio indisponível.");
  const options = result.flatMap((option) => {
    const id = String(option?.id ?? "");
    const price = option?.custom_price ?? option?.price;
    const priceCents = price != null && price !== "" ? Math.round(Number(price) * 100) : NaN;
    const days = Number(option?.custom_delivery_time ?? option?.delivery_time);
    if (option?.error || !/^\d{1,6}$/.test(id) || !Number.isSafeInteger(priceCents) || priceCents < 0
        || !Number.isInteger(days) || days < 1 || days > 365) return [];
    const label = [option.company?.name, option.name].filter((part) => typeof part === "string").join(" · ");
    return [{ id, priceCents, days, label: label || "Serviço " + id }];
  }).sort((a, b) => a.priceCents - b.priceCents);

  return { source: "melhor-envio", options };
}

export async function checkout(input, products) {
  const lines = priceCart(input.cart, products);
  const subtotalCents = subtotalOf(lines);
  const postcode = postcodeFrom(input.postcode);
  const rates = await shippingQuotes(lines, postcode);
  const shipping = rates.options.find((option) => option.id === input.shippingId);
  if (!shipping || shipping.priceCents !== input.shippingCents || subtotalCents !== input.subtotalCents) {
    throw new ShopError(409, "Seu total foi atualizado. Calcule o frete novamente para conferir.");
  }
  const reference = "mangue-teste-" + randomUUID();
  const token = process.env.MANGUE_MP_TEST_ACCESS_TOKEN;
  if (!token) {
    return { mode: "demo", reference, totalCents: subtotalCents + shipping.priceCents };
  }

  const returnUrl = shopOrigin + "/?pedido=" + reference;
  const preference = await providerRequest(paymentsApi + "/checkout/preferences", token, "Mercado Pago", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      items: lines.map(({ product, size, quantity }) => ({
        id: product.id + (size ? "/" + size : ""),
        title: product.name + (size ? " · " + size : ""),
        quantity,
        currency_id: "BRL",
        unit_price: product.priceCents / 100,
      })),
      external_reference: reference,
      back_urls: { success: returnUrl, pending: returnUrl, failure: returnUrl },
      auto_return: "approved",
      expires: true,
      expiration_date_to: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      shipments: {
        cost: shipping.priceCents / 100,
        receiver_address: { zip_code: postcode },
      },
      metadata: { test_order: true, shipping_service: shipping.id },
    }),
  });

  let redirect;
  try {
    redirect = new URL(preference.sandbox_init_point);
  } catch {
    throw new ShopError(502, "O Mercado Pago ainda não retornou um checkout de teste.");
  }
  const sandboxHosts = ["sandbox.mercadopago.com", "sandbox.mercadopago.com.br"];
  if (redirect.protocol !== "https:" || redirect.username || redirect.password
      || !sandboxHosts.includes(redirect.host)) {
    throw new ShopError(502, "O Mercado Pago ainda não retornou um checkout de teste.");
  }
  return { mode: "mercado-pago", redirect: redirect.href };
}

export async function paymentStatus(paymentId, reference) {
  const token = process.env.MANGUE_MP_TEST_ACCESS_TOKEN;
  if (!token || !paymentId || !/^\d{1,24}$/.test(paymentId) || !testReference.test(reference ?? "")) {
    throw new ShopError(400, "Confira a referência do pagamento de teste.");
  }
  const payment = await providerRequest(paymentsApi + "/v1/payments/" + paymentId, token, "Mercado Pago");
  if (payment.live_mode !== false || payment.external_reference !== reference) {
    throw new ShopError(404, "Pagamento de teste indisponível.");
  }
  if (payment.status === "approved") return "approved";
  if (["pending", "in_process", "authorized", "in_mediation"].includes(payment.status)) return "pending";
  return "incomplete";
}
