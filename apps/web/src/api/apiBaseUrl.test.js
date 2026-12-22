import assert from "node:assert/strict";
import test from "node:test";
import { env } from "node:process";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { resolveApiBaseUrl } from "./apiBaseUrl.js";

test("development keeps a convenient local API fallback", () => {
  assert.equal(resolveApiBaseUrl(undefined, "development"), "http://localhost:5000/api");
  assert.equal(resolveApiBaseUrl(undefined, "development", "http://localhost:5001/api"), "http://localhost:5001/api");
});

test("production requires an explicit HTTPS API base URL", () => {
  assert.throws(() => resolveApiBaseUrl(undefined, "production"), /must be configured/);
  assert.throws(() => resolveApiBaseUrl("http://api.example.test/api", "production"), /must use HTTPS/);
  assert.equal(resolveApiBaseUrl("https://api.example.test/api", "production"), "https://api.example.test/api");
});

test("invalid, credential-bearing, and non-origin URL forms are rejected", () => {
  for (const value of ["not a URL", "//api.example.test/api", "https://user:pass@api.example.test/api",
    "https://api.example.test/api?key=private", "https://api.example.test/api#fragment",
    "https:api.example.test", "https:///api.example.test", "https://@api.example.test",
    "https://api.example.test/api?", "https://api.example.test/api#"]) {
    assert.throws(() => resolveApiBaseUrl(value, "production"));
  }
});

test("Vite validates every web build and bundles only the configured API base URL", async (t) => {
  const originalUrl = env.VITE_API_BASE_URL;
  const originalNodeEnv = env.NODE_ENV;
  t.after(() => {
    if (originalUrl === undefined) delete env.VITE_API_BASE_URL;
    else env.VITE_API_BASE_URL = originalUrl;
    if (originalNodeEnv === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = originalNodeEnv;
  });

  const root = fileURLToPath(new URL("../../", import.meta.url));
  const bundle = (mode) => build({ root, mode, logLevel: "silent", build: { write: false } });
  delete env.VITE_API_BASE_URL;
  await assert.rejects(bundle("production"), /must be configured/);
  await assert.rejects(bundle("staging"), /must be configured/);
  env.VITE_API_BASE_URL = "not-a-url";
  await assert.rejects(bundle("production"), /valid absolute API URL/);
  env.VITE_API_BASE_URL = "http://api.example.test/api";
  await assert.rejects(bundle("production"), /must use HTTPS/);

  env.NODE_ENV = "development";
  env.VITE_API_BASE_URL = "https://api.example.test/api/";
  const { output } = await bundle("staging");
  const javascript = output.filter(({ type }) => type === "chunk").map(({ code }) => code).join("\n");
  assert.ok(/baseURL:["'\x60]https:\/\/api\.example\.test\/api["'\x60]/.test(javascript), "Axios uses the normalized API URL");
  assert.ok(!/http:\/\/localhost:(5000|5001)\/api/.test(javascript), "bundle omits development API URLs");
});
