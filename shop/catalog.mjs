export const categories = {
  "moda-praia": "Moda praia",
  bones: "Bonés",
  canga: "Canga",
  camiseta: "Camiseta",
  bermuda: "Bermuda",
  vestido: "Vestido",
  neoprene: "Neoprene",
};

export class ShopError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const seedProducts = [
  ["biquini-mangue", "Biquíni MANGUE", "moda-praia", 18900, ["P", "M", "G"], 180],
  ["sunga-black", "Sunga Black", "moda-praia", 12900, ["P", "M", "G", "GG"], 150],
  ["maio-restinga", "Maiô Restinga", "moda-praia", 21900, ["P", "M", "G"], 220],
  ["bone-costeiro", "Boné Costeiro", "bones", 9900, [], 100],
  ["canga-sunset", "Canga Sunset", "canga", 8900, [], 380],
  ["camiseta-surf", "Camiseta Surf", "camiseta", 14900, ["P", "M", "G", "GG"], 240],
  ["bermuda-surf", "Bermuda Surf", "bermuda", 15900, ["P", "M", "G", "GG"], 280],
  ["vestido-brisa", "Vestido Brisa", "vestido", 19900, ["P", "M", "G"], 300],
  ["camiseta-neoprene-mangue", "Camiseta de neoprene manga longa", "neoprene", 24900, ["P", "M", "G", "GG"], 420],
];

const individualBeachwearPhotos = new Set(["biquini-mangue", "sunga-black", "maio-restinga"]);

function defaultProductImage(id, category) {
  const filename = category === "moda-praia" && individualBeachwearPhotos.has(id) ? id : category;
  return "/assets/" + filename + ".webp";
}

export const demoCatalog = seedProducts.map(([
  id, name, category, priceCents, sizes, weightGrams,
]) => ({
  id,
  name,
  category,
  priceCents,
  image: defaultProductImage(id, category),
  imagePosition: "center",
  sizes,
  stock: 12,
  description: "",
  weightGrams,
  widthCm: 18,
  heightCm: category === "bones" ? 11 : 4,
  lengthCm: 24,
}));

const combinedCategory = "cangas-camisetas";
const addedDemoCategories = new Set(["bermuda", "vestido", "neoprene"]);

function categoryFromStoredProduct({ id, name, category }) {
  if (category !== combinedCategory && category !== "moda-praia") return category;
  const label = name.toLowerCase();
  if (/\bneoprene\b/.test(label)) return "neoprene";

  if (category === combinedCategory) {
    const type = label.match(/\b(canga|camiseta|bermuda|vestido)s?\b/)?.[1];
    return type ?? (id === "camiseta-surf" ? "camiseta" : "canga");
  }
  return label.match(/\b(bermuda|vestido)s?\b/)?.[1] ?? category;
}

export function migrateCatalog(products) {
  const oldDemo = products.some(({ id, category }) =>
    category === combinedCategory && (id === "canga-sunset" || id === "camiseta-surf"),
  );
  const migrated = products.map((product) => {
    const category = categoryFromStoredProduct(product);
    const usedCategoryImage = product.image === "/assets/" + product.category + ".webp";
    const image = usedCategoryImage ? defaultProductImage(product.id, category) : product.image;
    if (category === product.category && image === product.image) return product;
    return {
      ...product,
      category,
      image,
      imagePosition: usedCategoryImage ? "center" : product.imagePosition,
    };
  });
  if (!oldDemo) return migrated;

  // A primeira edição grava as categorias individuais e encerra a inclusão dos exemplos.
  const presentCategories = new Set(migrated.map((product) => product.category));
  const presentIds = new Set(migrated.map((product) => product.id));
  const examples = demoCatalog.filter(({ id, category }) =>
    addedDemoCategories.has(category) && !presentCategories.has(category) && !presentIds.has(id),
  );
  return [...migrated, ...examples];
}

export const photoPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpg|png|webp)$/;
const assetPattern = /^\/assets\/[a-z0-9-]+\.(?:webp|png|jpg|jpeg)$/;
const productIdPattern = /^[a-z0-9-]{1,64}$/;

export function integer(value, min, max, label) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ShopError(400, label + " deve ficar entre " + min + " e " + max + ".");
  }
  return value;
}

function field(value, min, max, label) {
  const content = typeof value === "string" ? value.trim() : "";
  if (content.length < min || content.length > max || /[\u0000-\u001f\u007f]/u.test(content)) {
    throw new ShopError(400, "Confira o campo " + label + ".");
  }
  return content;
}

export function productFrom(input, id, current) {
  if (!input || typeof input !== "object" || !Object.hasOwn(categories, input.category)) {
    throw new ShopError(400, "Escolha uma categoria válida.");
  }
  const image = field(input.image, 1, 150, "foto");
  const uploadedPhoto = image.startsWith("/api/shop?action=image&id=")
    && photoPattern.test(image.slice("/api/shop?action=image&id=".length));
  if (!assetPattern.test(image) && !uploadedPhoto) {
    throw new ShopError(400, "Escolha uma foto da loja.");
  }
  if (!Array.isArray(input.sizes) || input.sizes.length > 12) {
    throw new ShopError(400, "Informe até 12 tamanhos.");
  }
  const sizes = [...new Set(input.sizes.map((size) => field(size, 1, 16, "tamanho")))];
  return {
    id,
    name: field(input.name, 2, 65, "nome"),
    category: input.category,
    priceCents: integer(input.priceCents, 1, 9999999, "O preço em centavos"),
    description: field(input.description, 0, 450, "descrição"),
    image,
    imagePosition: current?.image === image ? current.imagePosition : "center",
    sizes,
    stock: integer(input.stock, 0, 99999, "O estoque"),
    weightGrams: integer(input.weightGrams, 1, 30000, "O peso em gramas"),
    widthCm: integer(input.widthCm, 1, 100, "A largura em centímetros"),
    heightCm: integer(input.heightCm, 1, 100, "A altura em centímetros"),
    lengthCm: integer(input.lengthCm, 1, 100, "O comprimento em centímetros"),
  };
}

export function postcodeFrom(value) {
  const postcode = typeof value === "string" ? value.trim() : "";
  if (!/^\d{5}-?\d{3}$/.test(postcode)) {
    throw new ShopError(400, "Informe um CEP com oito dígitos.");
  }
  return postcode.replace("-", "");
}

export function priceCart(cart, products) {
  if (!Array.isArray(cart) || cart.length === 0 || cart.length > 24) {
    throw new ShopError(400, "Confira os itens da sacola.");
  }
  const entries = new Map();
  const counts = new Map();
  const byId = new Map(products.map((product) => [product.id, product]));
  for (const line of cart) {
    const product = line && typeof line.id === "string" && productIdPattern.test(line.id)
      ? byId.get(line.id)
      : null;
    if (!product) throw new ShopError(409, "Um item saiu da coleção. Atualize a sacola.");
    const size = line.size;
    if (product.sizes.length ? !product.sizes.includes(size) : size !== "") {
      throw new ShopError(409, "Escolha um tamanho disponível para " + product.name + ".");
    }
    const quantity = integer(line.quantity, 1, 20, "A quantidade");
    const requested = (counts.get(product.id) ?? 0) + quantity;
    if (requested > product.stock || requested > 20) {
      throw new ShopError(409, "Confira a quantidade disponível de " + product.name + ".");
    }
    counts.set(product.id, requested);
    const key = product.id + "/" + size;
    const combined = (entries.get(key)?.quantity ?? 0) + quantity;
    entries.set(key, { product, size, quantity: combined });
  }
  return [...entries.values()];
}

export function subtotalOf(lines) {
  return lines.reduce((total, line) => total + line.product.priceCents * line.quantity, 0);
}
