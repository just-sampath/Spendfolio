import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
const list = (dir) =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) =>
      e.isDirectory() ? list(path.join(dir, e.name)) : [path.join(dir, e.name)],
    );
const files = list("dist").filter((f) => !f.endsWith("/sw.js"));
const version = createHash("sha256")
  .update(
    files
      .map((f) => createHash("sha256").update(fs.readFileSync(f)).digest("hex"))
      .join(""),
  )
  .digest("hex")
  .slice(0, 16);
const relative = files.map((f) => "./" + f.slice(5));
fs.writeFileSync(
  "dist/sw.js",
  `const CACHE='spendfolio-${version}';const ASSETS=${JSON.stringify(relative)};self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS))));self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('spendfolio-')&&k!==CACHE).map(k=>caches.delete(k))))));self.addEventListener('fetch',e=>{const url=new URL(e.request.url);if(e.request.method!=='GET'||url.origin!==self.location.origin||!url.href.startsWith(self.registration.scope))return;if(e.request.mode==='navigate'){e.respondWith(caches.open(CACHE).then(c=>c.match('./index.html')).then(r=>r||fetch(e.request)));return;}e.respondWith(caches.open(CACHE).then(c=>c.match(e.request)).then(r=>r||fetch(e.request)));});`,
);
