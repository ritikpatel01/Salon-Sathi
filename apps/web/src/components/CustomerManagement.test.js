import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { transformWithOxc } from "vite";

const componentUrl = new URL("./CustomerManagement.jsx", import.meta.url);
const { code } = await transformWithOxc(await readFile(componentUrl, "utf8"), fileURLToPath(componentUrl), {
  jsx: { runtime: "automatic" },
});
const hook = registerHooks({
  load(url, context, next) {
    if (url !== componentUrl.href) return next(url, context);
    return { format: "module", source: code, shortCircuit: true };
  },
});
let CustomerManagement;
try {
  ({ default: CustomerManagement } = await import(componentUrl.href));
} finally {
  hook.deregister();
}

test("customer directory renders accessible search and status controls and a loading state without fixture data", () => {
  const html = renderToStaticMarkup(createElement(CustomerManagement));
  assert.match(html, /aria-label="Customer management"/);
  assert.match(html, /Total customers/);
  assert.match(html, /Search customers<input[^>]*type="search"/);
  assert.match(html, /All statuses/);
  assert.match(html, /Add customer/);
  assert.match(html, /role="status">Loading customers/);
  assert.doesNotMatch(html, /View profile|No customers yet/);
});
