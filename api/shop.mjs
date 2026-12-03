import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { postcodeFrom, priceCart, productFrom, ShopError, subtotalOf } from "../shop/catalog.mjs";
import { checkout, paymentStatus, shippingQuotes, shopOrigin } from "../shop/checkout.mjs";
import { getPhoto, readCatalog, savePhoto, storageReady, writeCatalog } from "../shop/storage.mjs";

const cookieName = "mangue_admin";
const sessionSeconds = 2 * 60 * 60;
const allowedOrigins = new Set([shopOrigin]);
if (process.env.VERCEL_URL) allowedOrigins.add("https://" + process.env.VERCEL_URL);
if (!process.env.VERCEL && process.env.MANGUE_LOCAL_ORIGIN) {
  allowedOrigins.add(process.env.MANGUE_LOCAL_ORIGIN);
}

function json(data, status = 200, headers = {}) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}

async function readBytes(request, maxBytes) {
  if (Number(request.headers.get("content-length")) > maxBytes) {
    throw new ShopError(413, "O arquivo ou formulário excede o tamanho permitido.");
  }
  const reader = request.body?.getReader();
  if (!reader) throw new ShopError(400, "Envie os dados da solicitação.");
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > maxBytes) {
      await reader.cancel();
      throw new ShopError(413, "O arquivo ou formulário excede o tamanho permitido.");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, length);
}

async function readJson(request) {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    throw new ShopError(415, "Envie os dados em JSON.");
  }
  const bytes = await readBytes(request, 16 * 1024);
  try {
    const parsed = JSON.parse(bytes);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch {
    // Invalid and empty request bodies receive the same response.
  }
  throw new ShopError(400, "Confira os dados enviados.");
}

function adminSecret() {
  const secret = process.env.MANGUE_ADMIN_SECRET;
  if (!secret || secret.length < 24) throw new ShopError(503, "O acesso do administrador ainda precisa ser configurado.");
  return secret;
}

function constantEqual(a, b) {
  const hash = (word) => createHash("sha256").update(word).digest();
  return timingSafeEqual(hash(a), hash(b));
}

function signSession(secret, value) {
  return createHmac("sha256", secret).update("mangue-admin-v1:" + value).digest("hex");
}

function sessionCookie(request, token, age) {
  const secure = process.env.VERCEL || new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return cookieName + "=" + token + "; Max-Age=" + age
    + "; Path=/api/shop; HttpOnly; SameSite=Strict" + secure;
}

function requireAdmin(request) {
  const secret = adminSecret();
  const cookie = request.headers.get("cookie")?.match(/(?:^|;\s*)mangue_admin=([^;]+)/)?.[1] ?? "";
  const [expires, nonce, signature, extra] = cookie.split(".");
  if (extra !== undefined || !/^\d{10,13}$/.test(expires) || Number(expires) <= Date.now()
      || !/^[0-9a-f-]{36}$/.test(nonce ?? "") || !/^[0-9a-f]{64}$/.test(signature ?? "")
      || !constantEqual(signature, signSession(secret, expires + "." + nonce))) {
    throw new ShopError(401, "Entre no painel para continuar.");
  }
}

async function login(request) {
  const secret = adminSecret();
  const { password } = await readJson(request);
  if (typeof password !== "string" || !constantEqual(password, secret)) {
    throw new ShopError(401, "Acesso inválido.");
  }
  const value = String(Date.now() + sessionSeconds * 1000) + "." + randomUUID();
  const cookie = sessionCookie(request, value + "." + signSession(secret, value), sessionSeconds);
  return json({ authenticated: true }, 200, { "Set-Cookie": cookie });
}

async function editCatalog(request, remove) {
  requireAdmin(request);
  const input = await readJson(request);
  const { products, revision } = await readCatalog();
  if (input.revision !== revision) throw new ShopError(409, "O catálogo mudou. Recarregue o painel.");

  const current = products.find((product) => product.id === input.id);
  if (input.id && !current) throw new ShopError(404, "Produto indisponível.");
  let updated;

  if (remove) {
    if (!current) throw new ShopError(400, "Escolha o produto a excluir.");
    updated = products.filter((product) => product.id !== current.id);
  } else {
    if (!current && products.length >= 200) throw new ShopError(400, "O catálogo permite até 200 produtos.");
    const product = productFrom(input.product, current?.id ?? randomUUID(), current);
    updated = current
      ? products.map((item) => item.id === product.id ? product : item)
      : [...products, product];
  }

  const nextRevision = await writeCatalog(updated, revision);
  return json({ products: updated, revision: nextRevision, storageReady: true });
}

async function getAction(request, search) {
  switch (search.get("action")) {
    case "catalog": {
      const { products } = await readCatalog();
      return json({ products, sandboxPayment: Boolean(process.env.MANGUE_MP_TEST_ACCESS_TOKEN) });
    }
    case "admin-catalog":
      requireAdmin(request);
      return json({ ...await readCatalog(), storageReady });
    case "image":
      return getPhoto(search.get("id"));
    case "payment":
      return json({ status: await paymentStatus(search.get("id"), search.get("reference")) });
    default:
      throw new ShopError(404, "Serviço indisponível.");
  }
}

async function postAction(request, search) {
  if (!allowedOrigins.has(request.headers.get("origin"))) {
    throw new ShopError(403, "Origem da solicitação inválida.");
  }

  switch (search.get("action")) {
    case "shipping": {
      const input = await readJson(request);
      const { products } = await readCatalog();
      const items = priceCart(input.cart, products);
      const postcode = postcodeFrom(input.postcode);
      return json({ ...await shippingQuotes(items, postcode), subtotalCents: subtotalOf(items) });
    }
    case "checkout": {
      const input = await readJson(request);
      const { products } = await readCatalog();
      return json(await checkout(input, products));
    }
    case "login":
      return login(request);
    case "logout":
      return json({}, 200, { "Set-Cookie": sessionCookie(request, "", 0) });
    case "admin-save":
      return editCatalog(request, false);
    case "admin-delete":
      return editCatalog(request, true);
    case "admin-photo": {
      requireAdmin(request);
      const type = request.headers.get("content-type");
      if (!["image/jpeg", "image/png", "image/webp"].includes(type)) {
        throw new ShopError(415, "Use uma foto JPEG, PNG ou WebP.");
      }
      return json({ image: await savePhoto(await readBytes(request, 2 * 1024 * 1024), type) });
    }
    default:
      throw new ShopError(404, "Serviço indisponível.");
  }
}

export default {
  async fetch(request) {
    try {
      const search = new URL(request.url).searchParams;
      if (request.method === "GET") return await getAction(request, search);
      if (request.method === "POST") return await postAction(request, search);
      return json({ error: "Método indisponível." }, 405, { Allow: "GET, POST" });
    } catch (error) {
      if (error instanceof ShopError) return json({ error: error.message }, error.status);
      console.error("[mangue] Falha na API", error.name);
      return json({ error: "A loja está temporariamente indisponível. Tente novamente." }, 500);
    }
  },
};
