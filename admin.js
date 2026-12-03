const $ = (selector) => document.querySelector(selector);
const endpoint = "/api/shop?action=";
const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const loginForm = $("#admin-login");
const logoutButton = $("#admin-logout");
const catalogSection = $("#admin-catalog");
const adminStatus = $("#admin-status");
const editor = $("#admin-editor");
const editForm = $("#admin-product-form");
const editorStatus = $("#admin-editor-status");
const deletion = $("#admin-delete");
const deleteStatus = $("#admin-delete-status");
const deleteButton = $("#delete-product");

let catalog;
let editing;
let uploadedPhoto;
let removing;
let saving = false;
let deleting = false;

async function api(action, data) {
  const options = {};
  if (data !== undefined) {
    const file = data instanceof File;
    options.method = "POST";
    options.headers = { "Content-Type": file ? data.type : "application/json" };
    options.body = file ? data : JSON.stringify(data);
  }
  let response;
  let result;
  try {
    response = await fetch(endpoint + action, options);
    result = await response.json();
  } catch {
    throw new Error("Falha na conexão. Tente novamente.");
  }
  if (!response.ok) {
    const error = new Error(result.error ?? "A solicitação não foi concluída.");
    error.status = response.status;
    throw error;
  }
  return result;
}

function action(label, product, cb) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "button card-button";
  button.textContent = label;
  button.setAttribute("aria-label", label + " " + product.name);
  button.disabled = !catalog.storageReady;
  button.addEventListener("click", cb);
  return button;
}

function renderCatalog(next) {
  catalog = next;
  const list = $("#admin-products");
  list.replaceChildren(...catalog.products.map((product) => {
    const item = document.createElement("li");
    const image = document.createElement("img");
    image.alt = "";
    image.width = 52;
    image.height = 52;
    image.src = product.image;
    image.loading = "lazy";
    image.onerror = () => { image.hidden = true; };
    const copy = document.createElement("div");
    const title = document.createElement("h3");
    title.textContent = product.name;
    const detail = document.createElement("p");
    detail.textContent = money.format(product.priceCents / 100) + " · Estoque " + product.stock;
    copy.append(title, detail);
    const controls = document.createElement("div");
    controls.className = "admin-row-actions";
    controls.append(
      action("Editar", product, () => openEditor(product)),
      action("Excluir", product, () => openDeletion(product)),
    );
    item.append(image, copy, controls);
    return item;
  }));
  $("#admin-empty").hidden = catalog.products.length > 0;
  $("#new-product").disabled = !catalog.storageReady;
}

function openEditor(product) {
  editing = product;
  uploadedPhoto = "";
  editForm.reset();
  editorStatus.textContent = "";
  $("#admin-editor-title").textContent = product ? "Editar produto" : "Cadastrar produto";
  const fields = {
    name: product?.name ?? "",
    category: product?.category ?? "moda-praia",
    price: product ? (product.priceCents / 100).toFixed(2) : "",
    stock: product?.stock ?? 0,
    sizes: product?.sizes.join(", ") ?? "",
    description: product?.description ?? "",
    weightGrams: product?.weightGrams ?? "",
    widthCm: product?.widthCm ?? "",
    heightCm: product?.heightCm ?? "",
    lengthCm: product?.lengthCm ?? "",
  };
  for (const [field, value] of Object.entries(fields)) {
    editForm.elements.namedItem(field).value = value;
  }
  editor.showModal();
  editForm.elements.namedItem("name").focus();
}

function openDeletion(product) {
  removing = product;
  $("#admin-delete-message").textContent = "Excluir “" + product.name + "” do catálogo?";
  deleteStatus.textContent = "";
  deletion.showModal();
}

function showLogin(message = "") {
  catalogSection.hidden = true;
  logoutButton.hidden = true;
  loginForm.hidden = false;
  loginForm.reset();
  adminStatus.textContent = message;
}

async function loadAdmin() {
  try {
    renderCatalog(await api("admin-catalog"));
    catalogSection.hidden = false;
    logoutButton.hidden = false;
    loginForm.hidden = true;
    adminStatus.textContent = catalog.storageReady ? "" : "Conecte o armazenamento para editar a coleção.";
  } catch (error) {
    if (error.status === 503) adminStatus.textContent = error.message;
    else showLogin(error.status === 401 ? "" : error.message);
  }
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const control = loginForm.querySelector("button");
  if (control.disabled) return;
  control.disabled = true;
  adminStatus.textContent = "Verificando acesso...";
  try {
    const { password } = Object.fromEntries(new FormData(loginForm));
    await api("login", { password });
    loginForm.reset();
    await loadAdmin();
  } catch (error) {
    adminStatus.textContent = error.message;
  } finally {
    control.disabled = false;
  }
});

logoutButton.addEventListener("click", async () => {
  if (logoutButton.disabled) return;
  logoutButton.disabled = true;
  try {
    await api("logout", {});
    showLogin("Sessão encerrada.");
    $("#admin-products").replaceChildren();
    catalog = null;
  } catch (error) {
    adminStatus.textContent = error.message;
  } finally {
    logoutButton.disabled = false;
  }
});

$("#new-product").addEventListener("click", () => openEditor());
editor.addEventListener("cancel", (event) => { if (saving) event.preventDefault(); });
deletion.addEventListener("cancel", (event) => { if (deleting) event.preventDefault(); });
editForm.elements.namedItem("photo").addEventListener("change", () => { uploadedPhoto = ""; });

editForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (saving) return;
  saving = true;
  const saveButton = editForm.querySelector("button");
  const closeButton = editor.querySelector(".close-button");
  saveButton.disabled = true;
  closeButton.disabled = true;
  editorStatus.textContent = "Salvando...";

  try {
    const values = Object.fromEntries(new FormData(editForm));
    if (values.photo.size > 2 * 1024 * 1024) throw new Error("Escolha uma foto de até 2 MB.");
    if (values.photo.size && !uploadedPhoto) {
      uploadedPhoto = (await api("admin-photo", values.photo)).image;
    }
    const categoryImage = "/assets/" + values.category + ".webp";
    const customImage = editing?.image !== "/assets/" + editing?.category + ".webp" ? editing?.image : "";
    const product = {
      name: values.name,
      category: values.category,
      priceCents: Math.round(Number(values.price) * 100),
      description: values.description,
      stock: Number(values.stock),
      sizes: values.sizes.split(",").map((size) => size.trim()).filter(Boolean),
      image: uploadedPhoto || customImage || categoryImage,
      weightGrams: Number(values.weightGrams),
      widthCm: Number(values.widthCm),
      heightCm: Number(values.heightCm),
      lengthCm: Number(values.lengthCm),
    };
    renderCatalog(await api("admin-save", { id: editing?.id, product, revision: catalog.revision }));
    adminStatus.textContent = editing ? "Produto atualizado." : "Produto cadastrado.";
    editor.close();
    $("#new-product").focus();
  } catch (error) {
    editorStatus.textContent = error.message;
  } finally {
    saving = false;
    saveButton.disabled = false;
    closeButton.disabled = false;
  }
});

deleteButton.addEventListener("click", async () => {
  if (deleting) return;
  deleting = true;
  const cancelButton = deletion.querySelector("form button");
  deleteButton.disabled = true;
  cancelButton.disabled = true;
  deleteStatus.textContent = "Excluindo...";
  try {
    renderCatalog(await api("admin-delete", { id: removing.id, revision: catalog.revision }));
    deletion.close();
    adminStatus.textContent = "Produto excluído.";
    $("#new-product").focus();
  } catch (error) {
    deleteStatus.textContent = error.message;
  } finally {
    deleting = false;
    deleteButton.disabled = false;
    cancelButton.disabled = false;
  }
});

loadAdmin();
