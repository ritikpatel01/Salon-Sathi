import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import react from "@vitejs/plugin-react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { build } from "vite";

async function loadAccount() {
  const entry = fileURLToPath(new URL("./AccountSecurity.jsx", import.meta.url));
  const { output } = await build({ configFile: false, envDir: false, envPrefix: "SALONSATHI_TEST_UNUSED_", logLevel: "silent", plugins: [react()], build: { ssr: entry, write: false, rollupOptions: { output: { format: "cjs" } } } });
  const chunk = output.find((item) => item.type === "chunk" && item.isEntry);
  const fixture = { exports: {} };
  const realReact = createRequire(import.meta.url)("react");
  const safeUser = { name: "Fixture Owner", email: "owner@example.test", role: "salonOwner", isActive: true, createdAt: "2025-01-01T00:00:00.000Z", password: "secret-password-hash", sessionVersion: 92 };
  new Function("require", "module", "exports", chunk.code)((name) => name === "react"
    ? { ...realReact, useContext: () => ({ user: safeUser, logout: async () => {} }) }
    : name === "react-router-dom" ? { useNavigate: () => () => {} } : createRequire(import.meta.url)(name), fixture, fixture.exports);
  return fixture.exports;
}

test("Account & Security renders safe account fields, accessible password controls and policy guidance", async () => {
  const AccountSecurity = await loadAccount();
  assert.equal(typeof AccountSecurity, "function");
  const html = renderToStaticMarkup(createElement(AccountSecurity));
  for (const text of ["Fixture Owner", "owner@example.test", "Account status", "Account created", "Current password", "New password", "Confirm new password", "72 UTF-8 bytes", "Change password", "Show password"]) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /secret-password-hash|sessionVersion|\b92\b/);
  assert.equal((html.match(/type="password"/g) || []).length, 3);
});
