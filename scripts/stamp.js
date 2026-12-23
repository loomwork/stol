// Stamps index.html with a fingerprint of the script and stylesheet, so a phone
// never pairs a freshly loaded page with an older cached script.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const hash = createHash("sha256");
for (const file of ["app.bundle.js", "style.css"]) hash.update(readFileSync(file));
const version = hash.digest("hex").slice(0, 10);

const html = readFileSync("index.html", "utf8")
  .replace(/app\.bundle\.js(\?v=[0-9a-f]+)?/, `app.bundle.js?v=${version}`)
  .replace(/style\.css(\?v=[0-9a-f]+)?/, `style.css?v=${version}`);
writeFileSync("index.html", html);
console.log(`stamped ${version}`);
