// Run inside the built client image via stdin. Never start the application.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";

const variant = process.argv[2];
assert.ok(variant === "default" || variant === "rpg");
for (const file of ["server.mjs", "server-headers.mjs", "server-meta-planner-proxy.mjs"]) {
  assert.ok(statSync(file).isFile(), file);
}
const index = readFileSync("dist/index.html", "utf8");
assert.ok(index.includes('id="root"'), "missing frontend entry");

const scripts = readdirSync("dist/assets").filter((name) => name.endsWith(".js"));
assert.ok(scripts.length, "missing JavaScript bundles");
// The RPG overlay alone receives this test-only authoring port at build time.
const hasPort = scripts.some((name) => /["']49321["']/.test(readFileSync("dist/assets/" + name, "utf8")));
assert.equal(hasPort, variant === "rpg", "unexpected RPG authoring port in bundled code");

for (const path of ["/experiments", "src", "node_modules", ".env"]) {
  assert.ok(!existsSync(path), "build input found in runtime image: " + path);
}
console.log(variant + " frontend image OK");
