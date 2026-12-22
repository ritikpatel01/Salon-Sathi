import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { transformWithOxc } from "vite";
import AuthContext from "../context/AuthContext.js";

const routeUrl = new URL("./ProtectedRoute.jsx", import.meta.url);
const { code } = await transformWithOxc(await readFile(routeUrl, "utf8"), fileURLToPath(routeUrl), {
  jsx: { runtime: "automatic" },
});
const hook = registerHooks({
  load(url, context, next) {
    if (url !== routeUrl.href) return next(url, context);
    return { format: "module", source: code, shortCircuit: true };
  },
});
let ProtectedRoute;
try {
  ({ default: ProtectedRoute } = await import(routeUrl.href));
} finally {
  hook.deregister();
}

const dashboard = "Private dashboard fixture";
function renderGuard(allowedRole, auth) {
  return renderToStaticMarkup(createElement(
    MemoryRouter, { initialEntries: ["/dashboard"] },
    createElement(AuthContext.Provider, { value: auth },
      createElement(Routes, null,
        createElement(Route, { element: createElement(ProtectedRoute, { allowedRoles: [allowedRole] }) },
          createElement(Route, { path: "/dashboard", element: createElement("main", null, dashboard) }),
        ),
      ),
    ),
  ));
}

test("a protected dashboard renders only for its authenticated role", () => {
  for (const allowedRole of ["salonOwner", "staff", "customer"]) {
    for (const role of ["salonOwner", "staff", "customer"]) {
      const html = renderGuard(allowedRole, { user: { role }, loading: false });
      assert.equal(html.includes(dashboard), role === allowedRole);
    }
    assert.doesNotMatch(renderGuard(allowedRole, { user: null, loading: false }), /Private dashboard fixture/);
  }
});

test("a stale user cannot bypass a failed session check and can retry without seeing the dashboard", () => {
  const html = renderGuard("staff", {
    user: { role: "staff" },
    loading: false,
    sessionError: "Unable to verify your session.",
    retrySession() {},
  });
  assert.match(html, /Unable to verify your session/);
  assert.match(html, /Retry/);
  assert.doesNotMatch(html, /Private dashboard fixture/);
});
