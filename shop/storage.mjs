import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BlobPreconditionFailedError, get, put } from "@vercel/blob";
import { demoCatalog, migrateCatalog, photoPattern, ShopError } from "./catalog.mjs";

const catalogPath = "mangue/catalog.json";
const localDirectory = process.env.VERCEL ? "" : process.env.MANGUE_LOCAL_DATA;
const useBlob = Boolean(
  process.env.BLOB_READ_WRITE_TOKEN
    || (process.env.BLOB_STORE_ID && process.env.VERCEL_OIDC_TOKEN),
);
export const storageReady = Boolean(localDirectory || useBlob);
let pendingLocalWrite = Promise.resolve();

async function readLocal(name) {
  try {
    return await readFile(join(localDirectory, name));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function digest(data) {
  return createHash("sha256").update(data).digest("hex");
}

export async function readCatalog() {
  if (useBlob) {
    const file = await get(catalogPath, { access: "private", useCache: false });
    if (file) {
      const products = await new Response(file.stream).json();
      return { products: migrateCatalog(products), revision: file.blob.etag };
    }
  } else if (localDirectory) {
    const file = await readLocal("catalog.json");
    if (file) return { products: migrateCatalog(JSON.parse(file)), revision: digest(file) };
  }
  return { products: demoCatalog, revision: "" };
}

function editConflict() {
  return new ShopError(409, "O catálogo mudou. Recarregue o painel antes de salvar.");
}

export async function writeCatalog(products, expectedRevision) {
  const body = JSON.stringify(products);
  if (useBlob) {
    try {
      const file = await put(catalogPath, body, {
        access: "private",
        contentType: "application/json",
        addRandomSuffix: false,
        ...(expectedRevision ? { ifMatch: expectedRevision } : {}),
      });
      return file.etag;
    } catch (error) {
      if (error instanceof BlobPreconditionFailedError) throw editConflict();
      if (!expectedRevision && (await readCatalog()).revision) throw editConflict();
      throw error;
    }
  }

  if (!localDirectory) throw new ShopError(503, "O armazenamento do catálogo ainda precisa ser conectado.");
  const write = pendingLocalWrite.then(async () => {
    const { revision } = await readCatalog();
    if (revision !== expectedRevision) throw editConflict();
    await mkdir(localDirectory, { recursive: true });
    const temporary = join(localDirectory, "catalog-" + randomUUID() + ".tmp");
    await writeFile(temporary, body, { flag: "wx" });
    await rename(temporary, join(localDirectory, "catalog.json"));
    return digest(body);
  });
  pendingLocalWrite = write.catch(() => {});
  return write;
}

const photoTypes = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

export async function savePhoto(bytes, type) {
  const extension = Object.keys(photoTypes).find((ext) => photoTypes[ext] === type);
  const magic = bytes.subarray(0, 12).toString("hex");
  const valid = {
    jpg: magic.startsWith("ffd8ff"),
    png: magic.startsWith("89504e470d0a1a0a"),
    webp: magic.startsWith("52494646") && magic.endsWith("57454250"),
  };
  if (!extension || !valid[extension]) {
    throw new ShopError(400, "Escolha uma imagem JPEG, PNG ou WebP válida.");
  }
  const name = randomUUID() + "." + extension;
  if (useBlob) {
    await put("mangue/photos/" + name, bytes, {
      access: "private",
      contentType: type,
      addRandomSuffix: false,
    });
  } else if (localDirectory) {
    await mkdir(localDirectory, { recursive: true });
    await writeFile(join(localDirectory, name), bytes, { flag: "wx" });
  } else {
    throw new ShopError(503, "O armazenamento de fotos ainda precisa ser conectado.");
  }
  return "/api/shop?action=image&id=" + name;
}

export async function getPhoto(name) {
  if (!name || !photoPattern.test(name)) throw new ShopError(404, "Foto indisponível.");
  const type = photoTypes[name.split(".").at(-1)];
  const file = useBlob
    ? (await get("mangue/photos/" + name, { access: "private" }))?.stream
    : localDirectory && await readLocal(name);

  if (!file) throw new ShopError(404, "Foto indisponível.");
  return new Response(file, {
    headers: {
      "Content-Type": type,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "public, max-age=86400, immutable",
    },
  });
}
