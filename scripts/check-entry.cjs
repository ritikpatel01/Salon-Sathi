"use strict";
// Parse transformed Vite output as data only. Never import or execute the response.
const { parse } = require("acorn");
const fs = require("node:fs");

function member(node, property) {
  return node?.type === "MemberExpression" &&
    (node.computed ? node.property.value : node.property.name) === property;
}

function rendersApp(source) {
  let body;
  try {
    body = parse(source, { ecmaVersion: "latest", sourceType: "module" }).body;
  } catch {
    return false;
  }
  const client = new Set(), roots = new Set(), apps = new Set();
  const runtime = new Set(), helpers = new Set();
  const methods = ["jsxDEV", "jsx", "jsxs"];
  const methodName = name => typeof name === "string" ? name.replace(/^_+/, "") : name;
  const fromRuntime = expr => methods.some(key => member(expr, key) ||
    (expr?.type === "MemberExpression" && methodName(expr.computed ? expr.property.value : expr.property.name) === key))
    && runtime.has(expr.object.name);
  const component = expr => expr?.type === "CallExpression" &&
    (helpers.has(expr.callee.name) || fromRuntime(expr.callee));
  // Vite can hoist CJS interop aliases before the imports that initialize them.
  // Collect import bindings first so the later alias declarations can be recognized.
  for (const node of body) {
    if (node.type !== "ImportDeclaration") continue;
    const path = node.source.value.split("?")[0];
    for (const spec of node.specifiers) {
      if (path === "/src/App.jsx" && spec.type === "ImportDefaultSpecifier") apps.add(spec.local.name);
      if (/^(?:react\/jsx(?:-dev)?-runtime|.*\/react_jsx(?:-dev)?-runtime(?:-[\w-]+)?\.js)$/.test(path)) {
        if (methods.includes(methodName(spec.imported?.name))) helpers.add(spec.local.name);
        else if (spec.type !== "ImportSpecifier") runtime.add(spec.local.name);
      }
      if (path === "react-dom/client" || /(?:^|\/)react-dom\/client(?:\.js)?$/.test(path) ||
          /\/react-dom_client(?:-[\w-]+)?\.js$/.test(path)) {
        if (spec.imported?.name === "createRoot") roots.add(spec.local.name);
        else if (spec.type !== "ImportSpecifier") client.add(spec.local.name);
      }
    }
  }
  for (const node of body) {
    if (node.type === "ImportDeclaration") continue;
    // Vite can rewrite a CommonJS named import into a property alias.
    if (node.type === "VariableDeclaration") {
      for (const { id, init } of node.declarations) {
        if (fromRuntime(init)) helpers.add(id.name);
        if (member(init, "createRoot") && client.has(init.object.name)) roots.add(id.name);
      }
    }
    const render = node.expression;
    if (node.type !== "ExpressionStatement" || render.type !== "CallExpression" ||
        !member(render.callee, "render") || render.arguments.length !== 1) continue;
    const root = render.callee.object;
    if (root.type !== "CallExpression" || root.arguments.length !== 1 ||
        !(roots.has(root.callee.name) || (member(root.callee, "createRoot") &&
          client.has(root.callee.object.name)))) continue;
    const mount = root.arguments[0];
    if (mount.type !== "CallExpression" || !member(mount.callee, "getElementById") ||
        mount.callee.object.name !== "document" || mount.arguments.length !== 1 ||
        mount.arguments[0].value !== "root") continue;
    const jsx = render.arguments[0];
    if (!component(jsx)) continue;
    // Accept direct JSX or the StrictMode wrapper used in apps/web/src/main.jsx.
    if (apps.has(jsx.arguments[0]?.name)) return true;
    const props = jsx.arguments[1];
    const child = props?.properties?.find(p => (p.key?.name ?? p.key?.value) === "children")?.value;
    if (component(child) && apps.has(child.arguments[0]?.name)) return true;
  }
  return false;
}

if (require.main === module) process.exitCode = rendersApp(fs.readFileSync(0, "utf8")) ? 0 : 2;
module.exports = { rendersApp };
