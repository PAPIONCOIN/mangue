const $ = (selector) => document.querySelector(selector);
const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const money = (cents) => currency.format(cents / 100);
const endpoint = "/api/shop?action=";
const cartKey = "mangue-sacola-v1";
const filterButtons = [...document.querySelectorAll("[data-category]")];
const productGrid = $("#product-grid");
const productDialog = $("#product-dialog");
const sizeInput = $("#product-size");
const cartDialog = $("#cart-dialog");
const cartToggle = $("#open-cart");
const shippingForm = $("#shipping-form");
const shippingButton = shippingForm.querySelector("button");
const postcodeInput = $("#shipping-postcode");
const paymentButton = $("#payment-button");
const cartStatus = $("#cart-status");
const shippingList = $("#shipping-list");
const postcodePattern = /^\d{5}-?\d{3}$/;

const requestedCategory = new URL(location.href).searchParams.get("categoria");
let category = filterButtons.some((button) => button.dataset.category === requestedCategory)
  ? requestedCategory
  : "todos";
let products = new Map();
let cart = [];
let shipping = null;
let quoteRequest = 0;
let paying = false;
let currentProduct;
let toastTimer;

async function api(action, data) {
  try {
    const response = await fetch(endpoint + action, data === undefined ? {} : {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) {
      const error = new Error(result.error ?? "Tente novamente em instantes.");
      error.status = response.status;
      throw error;
    }
    return result;
  } catch (error) {
    if (error.status) throw error;
    throw new Error("A conexão com a loja falhou. Tente novamente.");
  }
}

function normalizeName(text) {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
}

function lineKey({ id, size }) {
  return id + "/" + size;
}

function normalizeCart(value) {
  if (!Array.isArray(value)) return [];
  const lines = new Map();
  const counts = new Map();
  for (const line of value.slice(0, 24)) {
    const product = products.get(line?.id);
    if (!product || !Number.isInteger(line.quantity) || line.quantity < 1
        || (product.sizes.length ? !product.sizes.includes(line.size) : line.size !== "")) continue;
    const alreadyAdded = counts.get(product.id) ?? 0;
    const quantity = Math.min(Math.min(product.stock, 20) - alreadyAdded, line.quantity);
    if (quantity < 1) continue;
    const key = lineKey(line);
    lines.set(key, { id: line.id, size: line.size, quantity: (lines.get(key)?.quantity ?? 0) + quantity });
    counts.set(product.id, alreadyAdded + quantity);
  }
  return [...lines.values()];
}

function storedCart() {
  try {
    return normalizeCart(JSON.parse(localStorage.getItem(cartKey) ?? "[]"));
  } catch {
    return [];
  }
}

function setCart(lines, focus) {
  cart = normalizeCart(lines);
  try {
    localStorage.setItem(cartKey, JSON.stringify(cart));
  } catch {
    // Keep the in-memory cart available if browser storage is blocked.
  }
  clearShipping();
  renderCart(focus);
}

function showToast(message) {
  const status = $("#store-status");
  status.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { status.textContent = ""; }, 3700);
}

function setPhoto(img, product) {
  img.hidden = false;
  img.classList.remove("photo-top", "photo-center", "photo-bottom");
  img.classList.add("photo-" + product.imagePosition);
  img.onerror = () => {
    if (img.getAttribute("src") !== "/assets/moda-praia.webp") img.src = "/assets/moda-praia.webp";
    else img.hidden = true;
  };
  img.src = product.image;
}

function renderCatalog() {
  const term = normalizeName($("#catalog-search").value);
  const shown = [...products.values()].filter((product) =>
    (category === "todos" || product.category === category)
      && normalizeName(product.name + " " + product.description).includes(term),
  );

  productGrid.replaceChildren(...shown.map((product) => {
    const item = $("#product-card").content.cloneNode(true);
    item.querySelector("h3").textContent = product.name;
    item.querySelector(".product-price").textContent = money(product.priceCents);
    setPhoto(item.querySelector("img"), product);
    const picture = item.querySelector(".product-photo");
    const action = item.querySelector(".card-button");
    picture.setAttribute("aria-label", "Ver " + product.name);
    action.setAttribute("aria-label", "Ver opções de " + product.name);
    if (product.stock === 0) action.textContent = "Indisponível";
    picture.addEventListener("click", () => openProduct(product));
    action.addEventListener("click", () => openProduct(product));
    return item;
  }));
  const empty = $("#catalog-empty");
  empty.hidden = shown.length > 0;
  empty.textContent = products.size ? "Nenhum produto encontrado para essa busca." : "A coleção está sendo atualizada.";
  $("#catalog-status").textContent = shown.length + (shown.length === 1 ? " produto encontrado." : " produtos encontrados.");
  for (const button of filterButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.category === category));
  }
}

function openProduct(product) {
  currentProduct = product;
  $("#product-title").textContent = product.name;
  $("#product-description").textContent = [
    money(product.priceCents),
    product.stock ? product.description : "Indisponível no momento.",
  ].filter(Boolean).join(" · ");
  const image = productDialog.querySelector(".dialog-photo");
  image.alt = product.name;
  setPhoto(image, product);
  $("#size-field").hidden = product.sizes.length === 0 || product.stock === 0;
  sizeInput.disabled = $("#size-field").hidden;
  sizeInput.replaceChildren(new Option("Selecione o tamanho", ""), ...product.sizes.map((size) => new Option(size, size)));
  $("#product-form button").disabled = product.stock === 0;
  productDialog.showModal();
}

function countProduct(id) {
  return cart.reduce((count, line) => count + (line.id === id ? line.quantity : 0), 0);
}

function subtotal() {
  return cart.reduce((sum, line) => sum + products.get(line.id).priceCents * line.quantity, 0);
}

function selectedShipping() {
  const selected = shippingList.querySelector("input:checked");
  return shipping?.options.find((option) => option.id === selected?.value);
}

function renderTotals() {
  const delivery = selectedShipping();
  const base = subtotal();
  $("#cart-subtotal").textContent = money(base);
  $("#shipping-total").textContent = delivery ? money(delivery.priceCents) : "A calcular";
  $("#cart-total").textContent = delivery ? money(base + delivery.priceCents) : "A calcular";
  paymentButton.disabled = !delivery || paying;
}

function clearShipping() {
  quoteRequest += 1;
  shipping = null;
  shippingButton.disabled = false;
  $("#shipping-options").hidden = true;
  shippingList.replaceChildren();
  cartStatus.textContent = "";
  renderTotals();
}

function cartAction(text, label, kind, callback, disabled = false) {
  const control = document.createElement("button");
  control.type = "button";
  control.textContent = text;
  control.className = kind === "remove" ? "remove-line" : "quantity-button";
  control.dataset.action = kind;
  control.setAttribute("aria-label", label);
  control.disabled = disabled;
  control.addEventListener("click", callback);
  return control;
}

function changeLine(line, amount, action) {
  if (paying) return;
  const key = lineKey(line);
  const next = cart.map((item) => lineKey(item) === key ? { ...item, quantity: amount } : item);
  setCart(next, { key, action });
}

function renderCart(focus) {
  const count = cart.reduce((total, line) => total + line.quantity, 0);
  $("#cart-count").textContent = count;
  cartToggle.setAttribute("aria-label", "Sacola, " + count + (count === 1 ? " peça" : " peças"));
  $("#cart-empty").hidden = count > 0;
  $("#cart-checkout").hidden = count === 0;
  const list = $("#cart-items");
  list.replaceChildren(...cart.map((line) => {
    const product = products.get(line.id);
    const entry = document.createElement("li");
    entry.className = "cart-line";
    entry.dataset.key = lineKey(line);
    const title = document.createElement("h3");
    title.textContent = product.name;
    const details = document.createElement("p");
    details.textContent = [line.size, money(line.quantity * product.priceCents)].filter(Boolean).join(" · ");
    const controls = document.createElement("div");
    controls.className = "cart-line-actions";
    const label = product.name + (line.size ? " " + line.size : "");
    const amount = document.createElement("span");
    amount.textContent = line.quantity;
    controls.append(
      cartAction("−", "Reduzir quantidade de " + label, "less", () => changeLine(line, line.quantity - 1, "less"), paying || line.quantity <= 1),
      amount,
      cartAction("+", "Aumentar quantidade de " + label, "more", () => changeLine(line, line.quantity + 1, "more"), paying || countProduct(line.id) >= Math.min(product.stock, 20)),
      cartAction("Remover", "Remover " + label, "remove", () => changeLine(line, 0, "remove"), paying),
    );
    entry.append(title, details, controls);
    return entry;
  }));
  if (focus) {
    const row = [...list.children].find((entry) => entry.dataset.key === focus.key);
    const action = row?.querySelector('[data-action="' + focus.action + '"]:not(:disabled)')
      ?? row?.querySelector("button:not(:disabled)")
      ?? cartDialog.querySelector(".close-button");
    action.focus({ preventScroll: true });
  }
  renderTotals();
}

function renderShipping(result, postcode) {
  shipping = { ...result, postcode };
  $("#shipping-options").hidden = result.options.length === 0;
  $("#shipping-source").textContent = result.source === "melhor-envio"
    ? "Melhor Envio · ambiente de teste"
    : "Frete demonstrativo";
  shippingList.replaceChildren(...result.options.map((option, index) => {
    const label = document.createElement("label");
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "delivery";
    radio.value = option.id;
    radio.checked = index === 0;
    const text = document.createElement("span");
    text.textContent = option.label + " · " + option.days + (option.days === 1 ? " dia útil" : " dias úteis");
    const cost = document.createElement("strong");
    cost.textContent = money(option.priceCents);
    label.append(radio, text, cost);
    return label;
  }));
  cartStatus.textContent = result.options.length ? "" : "Nenhum frete disponível para esse CEP.";
  renderTotals();
}

function useProducts(result) {
  products = new Map(result.products.map((product) => [product.id, product]));
  paymentButton.textContent = result.sandboxPayment ? "Pagar no Mercado Pago em teste" : "Simular pagamento";
}

function purchaseResult(message) {
  const status = $("#purchase-status");
  status.textContent = message;
  status.hidden = false;
  status.focus();
}

async function checkPaymentReturn() {
  const url = new URL(location.href);
  const reference = url.searchParams.get("pedido");
  if (!reference) return;
  const paymentId = url.searchParams.get("payment_id");
  for (const key of ["pedido", "payment_id", "collection_id", "collection_status", "status", "external_reference",
    "payment_type", "merchant_order_id", "preference_id", "site_id", "processing_mode", "merchant_account_id"]) {
    url.searchParams.delete(key);
  }
  history.replaceState(null, "", url);

  if (!paymentId) {
    purchaseResult("Compra de teste não concluída. Sua sacola está disponível para tentar novamente.");
    return;
  }
  try {
    const params = new URLSearchParams({ id: paymentId, reference });
    const result = await api("payment&" + params);
    if (result.status === "approved") {
      setCart([]);
      purchaseResult("Pagamento de teste confirmado pelo Mercado Pago.");
    } else if (result.status === "pending") {
      purchaseResult("O Mercado Pago está processando o pagamento de teste.");
    } else {
      purchaseResult("Pagamento de teste não concluído. Tente novamente pela sacola.");
    }
  } catch {
    purchaseResult("O Mercado Pago ainda não confirmou o pagamento de teste.");
  }
}

$("#catalog-search").addEventListener("input", renderCatalog);
for (const button of filterButtons) {
  button.addEventListener("click", () => {
    category = button.dataset.category;
    const url = new URL(location.href);
    if (category === "todos") url.searchParams.delete("categoria");
    else url.searchParams.set("categoria", category);
    history.replaceState(null, "", url);
    renderCatalog();
  });
}

$("#product-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const size = sizeInput.disabled ? "" : sizeInput.value;
  const id = currentProduct.id;
  const existing = cart.find((line) => line.id === id && line.size === size);
  const full = countProduct(id) >= Math.min(currentProduct.stock, 20) || (!existing && cart.length >= 24);
  if (!full) {
    const next = existing
      ? cart.map((line) => line === existing ? { ...line, quantity: line.quantity + 1 } : line)
      : [...cart, { id, size, quantity: 1 }];
    setCart(next);
  }
  productDialog.close();
  showToast(full ? "Sua sacola atingiu o limite para esse item." : currentProduct.name + " adicionado à sacola.");
});

cartToggle.addEventListener("click", () => cartDialog.showModal());
cartDialog.addEventListener("cancel", (event) => { if (paying) event.preventDefault(); });
window.addEventListener("storage", (event) => {
  if (event.key !== cartKey || paying) return;
  cart = storedCart();
  clearShipping();
  renderCart();
});

postcodeInput.addEventListener("input", () => {
  const digits = postcodeInput.value.replace(/\D/g, "").slice(0, 8);
  postcodeInput.value = digits.length > 5 ? digits.slice(0, 5) + "-" + digits.slice(5) : digits;
  postcodeInput.setCustomValidity("");
  clearShipping();
});

shippingForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (paying) return;
  const postcode = postcodeInput.value;
  if (!postcodePattern.test(postcode)) {
    postcodeInput.setCustomValidity("Informe os oito dígitos do CEP.");
    postcodeInput.reportValidity();
    return;
  }
  clearShipping();
  const requestId = quoteRequest;
  shippingButton.disabled = true;
  cartStatus.textContent = "Calculando frete...";
  try {
    const result = await api("shipping", { cart, postcode });
    if (requestId !== quoteRequest) return;
    if (result.subtotalCents !== subtotal()) {
      const updated = await api("catalog");
      if (requestId !== quoteRequest) return;
      useProducts(updated);
      setCart(cart);
      renderCatalog();
      cartStatus.textContent = "A coleção foi atualizada. Calcule o frete novamente.";
      return;
    }
    renderShipping(result, postcode);
  } catch (error) {
    if (requestId === quoteRequest) cartStatus.textContent = error.message;
  } finally {
    if (requestId === quoteRequest) shippingButton.disabled = false;
  }
});

shippingList.addEventListener("change", renderTotals);
paymentButton.addEventListener("click", async () => {
  const delivery = selectedShipping();
  if (paying || !delivery) return;
  paying = true;
  postcodeInput.disabled = true;
  shippingButton.disabled = true;
  cartDialog.querySelector(".close-button").disabled = true;
  renderCart();
  cartStatus.textContent = "Preparando pagamento de teste...";
  try {
    const result = await api("checkout", {
      cart,
      postcode: shipping.postcode,
      shippingId: delivery.id,
      shippingCents: delivery.priceCents,
      subtotalCents: subtotal(),
    });
    if (result.mode === "mercado-pago") {
      location.assign(result.redirect);
    } else {
      setCart([]);
      postageReset();
      cartDialog.close();
      purchaseResult("Compra de teste concluída. Total demonstrativo de " + money(result.totalCents) + ".");
    }
  } catch (error) {
    if (error.status === 409) clearShipping();
    cartStatus.textContent = error.message;
  } finally {
    paying = false;
    postcodeInput.disabled = false;
    shippingButton.disabled = false;
    cartDialog.querySelector(".close-button").disabled = false;
    renderCart();
  }
});

function postageReset() {
  shippingForm.reset();
  postcodeInput.setCustomValidity("");
}

async function start() {
  const empty = $("#catalog-empty");
  empty.hidden = false;
  empty.textContent = "Carregando a coleção...";
  try {
    useProducts(await api("catalog"));
    $(".catalog-search").hidden = false;
    $(".catalog-filters").hidden = false;
    cartToggle.hidden = false;
    cart = storedCart();
    renderCatalog();
    renderCart();
    await checkPaymentReturn();
  } catch (error) {
    empty.textContent = error.message;
  }
}

start();
