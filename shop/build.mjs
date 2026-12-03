import { cp, mkdir } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const output = new URL("public/", root);
await mkdir(output, { recursive: true });

const publicFiles = [
  "index.html",
  "store.html",
  "admin.html",
  "styles.css",
  "home.css",
  "store.css",
  "store.js",
  "admin.css",
  "admin.js",
  "assets",
  "crab-logo.png",
  "Emblema MANGUE sobre pôr do sol.png",
];

await Promise.all(publicFiles.map((name) => cp(
  new URL(name, root), new URL(name, output), { recursive: true },
)));
