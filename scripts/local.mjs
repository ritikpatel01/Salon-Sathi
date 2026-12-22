import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import owner from "./local-owner.cjs";

const { root, home, ports, infra, record, boot, redisConfig, check, secure, privateText,
  directories, storage, command, binary, birth, live, listeners, peer, owned } = owner;
const [action, ...flags] = process.argv.slice(2);
const server = root + "/apps/server";
const hex = bytes => randomBytes(bytes).toString("hex");
const base = { PATH: process.env.PATH, NODE_ENV: "development" };
const version = fs.readFileSync(root + "/.nvmrc", "utf8").trim();
const node = Number(process.versions.node.split(".")[0]) >= 22 ? process.execPath :
  path.join(process.env.NVM_DIR || os.homedir() + "/.nvm", "versions/node/v" + version + "/bin/node");
const mkdir = dir => fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const write = (file, value) => fs.writeFileSync(file, value, { flag: "wx", mode: 0o600 });
const started = new Map();
let interrupted = false;

export function smtp(file = server + "/.env") {
  const keys = ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "SMTP_FROM", "SMTP_SECURE"];
  const values = {};
  for (const line of privateText(file).split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?(\w+)\s*=(.*)$/.exec(line);
    if (!match || !keys.includes(match[1])) continue;
    const key = match[1];
    check(!(key in values), "Duplicate " + key);
    let value = match[2].trim();
    const quote = value[0];
    if (["'", '"', "`"].includes(quote)) {
      let i = 1;
      for (; i < value.length && value[i] !== quote; i++) {
        if (quote !== "'" && value[i] === "\\") i++;
      }
      check(i < value.length && /^\s*(#.*)?$/.test(value.slice(i + 1)), "Invalid " + key);
      value = value.slice(1, i);
    } else value = value.split(/\s+#/, 1)[0];
    values[key] = value;
  }
  check(keys.slice(0, 5).every(k => values[k]), "Incomplete local SMTP settings");
  check(/^\d+$/.test(values.SMTP_PORT) && +values.SMTP_PORT >= 1 && +values.SMTP_PORT <= 65535 &&
    ["true", "false"].includes(values.SMTP_SECURE ?? "false"), "Invalid SMTP port or TLS setting");
  if (/^smtp\.gmail\.com\.*$/i.test(values.SMTP_HOST)) values.SMTP_PASS = values.SMTP_PASS.replaceAll(" ", "");
  check(values.SMTP_PASS, "Empty SMTP password");
  return { ...values, SALONSATHI_LOCAL_SMTP_ENABLED: "true" };
}

function environment(dir = home) {
  const id = storage(dir);
  const config = JSON.parse(privateText(dir + "/config/development.json"));
  check(config.id === id && Object.keys(config).length === 3 && config.jwt !== config.csrf &&
    [config.jwt, config.csrf].every(v => typeof v === "string" && /^[a-f0-9]{96}$/.test(v)),
    "Invalid local configuration");
  const env = { ...base, SALONSATHI_RUNTIME: "isolated", SALONSATHI_MANAGED: "1",
    SALONSATHI_LOCAL_RESOURCE_ID: id, SALONSATHI_DISPOSABLE_APPROVAL: id,
    SALONSATHI_BILLING_ENABLED: process.env.SALONSATHI_BILLING_ENABLED ?? "true",
    SALONSATHI_TRIAL_ENROLLMENT_ENABLED: process.env.SALONSATHI_TRIAL_ENROLLMENT_ENABLED ?? "true",
    SALONSATHI_TRIAL_PLAN: "pro", SALONSATHI_TRIAL_PLAN_VERSION: "1",
    JWT_SECRET: config.jwt, CSRF_SECRET: config.csrf, PORT: "5000", FRONTEND_URL: "http://localhost:5173",
    MONGO_URI: "mongodb://127.0.0.1:27127/salonsathi_test?replicaSet=" + id,
    REDIS_URL: "redis://127.0.0.1:6397", SALONSATHI_BOOKING_EXPIRY_ENABLED: "false",
    SALONSATHI_CLOUDINARY_CLEANUP_ENABLED: "false" };
  if (flags.includes("--local-smtp")) Object.assign(env, smtp());
  if (flags.includes("--public-booking")) {
    const file = dir + "/config/public-booking-fingerprint.key";
    if (!fs.existsSync(file)) write(file, hex(32));
    const key = privateText(file);
    check(/^[a-f0-9]{64}$/.test(key), "Invalid public booking key");
    Object.assign(env, { PUBLIC_BOOKING_DEPLOYMENT_READY: "true", PUBLIC_BOOKING_ORIGIN: env.FRONTEND_URL,
      PUBLIC_BOOKING_FINGERPRINT_KEY: key, SALONSATHI_BOOKING_EXPIRY_ENABLED: "true" });
  }
  helper(env, "validate");
  return env;
}

function setup() {
  const stage = home + ".pending";
  if (fs.existsSync(home)) {
    check(!fs.existsSync(stage), "Ambiguous setup state");
    environment();
    return console.log("Existing configuration validated and preserved");
  }
  if (!fs.existsSync(stage)) {
    const id = "ss_local_" + hex(16);
    for (const name of ["config", ...infra]) mkdir(stage + "/" + name);
    write(stage + "/config/redis.conf", redisConfig);
    write(stage + "/config/development.json", JSON.stringify({ id, jwt: hex(48), csrf: hex(48) }));
    write(stage + "/ownership.json", JSON.stringify({ root, home, directories: directories(stage), identity: id }));
  }
  environment(stage);
  check(infra.every(n => !fs.readdirSync(stage + "/" + n).length) &&
    fs.readdirSync(stage).length === 4 && fs.readdirSync(stage + "/config").length === 2,
    "Unexpected pending storage");
  fs.renameSync(stage, home);
  console.log("Created private development configuration");
}

// Map open /proc directories to child descriptors 3 and above. The network
// guard revalidates these handles, the launch records and both TCP endpoints.
function withProof(names, id, run) {
  const fds = [], proof = {};
  try {
    for (const name of names) {
      const current = owned(name, id);
      const fd = 3 + fds.length;
      fds.push(fs.openSync("/proc/" + current.pid, "r"));
      check(current.digest === owned(name, id).digest, name + " changed");
      proof[name] = { ...current, fd };
    }
    return run(fds, names.length ? { SALONSATHI_PROOF: JSON.stringify(proof) } : {});
  } finally { for (const fd of fds) fs.closeSync(fd); }
}

function helper(env, mode, timeout = 45000) {
  const indexes = mode === "indexes";
  const name = indexes ? "mongo" : mode.split("-")[0];
  const validate = mode === "validate";
  const keys = validate ? ["JWT_SECRET", "CSRF_SECRET"] : ["SALONSATHI_RUNTIME", "SALONSATHI_MANAGED",
    "SALONSATHI_LOCAL_RESOURCE_ID", "SALONSATHI_DISPOSABLE_APPROVAL", name === "mongo" ? "MONGO_URI" : "REDIS_URL"];
  const vars = Object.fromEntries(keys.map(key => [key, env[key]]));
  const args = indexes ? ["--require", "./scripts/local-net.cjs", "scripts/indexes.js", ...flags]
    : ["scripts/local-check.cjs", mode];
  const result = withProof(validate ? [] : [name], env.SALONSATHI_LOCAL_RESOURCE_ID, (fds, proof) =>
    spawnSync(node, args, { cwd: server, env: { ...base, ...vars, ...proof }, timeout,
      stdio: ["ignore", indexes ? "inherit" : "ignore", "pipe", ...fds] }));
  if (result.error) throw result.error;
  if (mode.endsWith("-probe") && [3, 4].includes(result.status)) return result.status;
  check(result.status === 0, mode + " failed (exit " + result.status + "). Check ownership and private logs.");
  return 0;
}

export function readRecord(file) {
  try {
    const s = fs.lstatSync(file);
    check(s.isFile() && s.nlink === 1 && s.uid === process.getuid(), "Unsafe process record " + file);
    return JSON.parse(fs.readFileSync(file, "utf8"));
  }
  catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) return null;
    throw error;
  }
}

const current = name => readRecord(record(name));

export function inspectData(dir) {
  const device = fs.statSync(dir).dev;
  for (const file of fs.readdirSync(dir)) {
    const entry = path.join(dir, file);
    const info = fs.lstatSync(entry);
    check(info.uid === process.getuid() && info.dev === device, "Foreign database entry");
    if (info.isDirectory()) inspectData(entry);
    else check(info.isFile() && info.nlink === 1, "Unsafe database entry");
  }
}

async function launch(name, env) {
  check(!interrupted, "Interrupted");
  const id = env.SALONSATHI_LOCAL_RESOURCE_ID;
  const database = infra.includes(name);
  const old = current(name);
  if (listeners(name).length) {
    check(live(old), "Port " + ports[name] + " occupied by an unverified listener");
    owned(name, id);
    return;
  }
  check(!live(old), name + " is still running without its listener");
  const cwd = database ? home + "/" + name : root + "/apps/" + name;
  if (database) inspectData(cwd);
  const [exe, ...args] = command(name, id, node);
  const vars = database ? base : name === "server" ? env :
    { ...base, CI: "true", SALONSATHI_LOCAL_WEB: "1", VITE_API_BASE_URL: "http://localhost:5000/api" };
  const token = hex(24);
  const log = home + "/" + name + "-" + hex(6) + ".log";
  const output = fs.openSync(log, "wx", 0o600);
  let child;
  try {
    child = withProof(name === "server" ? infra : [], id, (fds, proof) =>
      spawn(exe, args, { cwd, detached: true, stdio: ["ignore", output, output, ...fds],
        env: { ...vars, ...proof, SALONSATHI_OWNER: token } }));
  } finally { fs.closeSync(output); }
  await once(child, "spawn");
  try {
    const data = { pid: child.pid, start: birth(child.pid), boot, identity: id, token };
    if (!database) Object.assign(data, { node, binary: binary(node) });
    const temp = record(name) + "." + hex(6);
    write(temp, JSON.stringify(data));
    fs.renameSync(temp, record(name));
    started.set(name, { child, token, log });
    console.log(name, "PID", child.pid, "log", log);
  } catch (error) { child.kill("SIGTERM"); throw error; }
}

async function stop(name, expected) {
  const id = storage(home, name);
  const data = current(name);
  if (expected && data?.token !== expected) return;
  if (live(data)) {
    check(owned(name, id, false).pid === data.pid, "Ownership changed");
    process.kill(data.pid, "SIGTERM");
    const deadline = Date.now() + 30000;
    while (live(data) && Date.now() < deadline) await delay(100);
    check(!live(data), "Shutdown timed out for " + name);
  }
  check(!listeners(name).length, "Unverified listener on " + ports[name]);
  if (data && current(name)?.token === data.token) fs.unlinkSync(record(name));
}

function get(name, pid, url, type) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: ports[name], path: url, agent: false,
      headers: { Host: "localhost:" + ports[name] }, signal: AbortSignal.timeout(2500) }, res => {
      let body = "";
      res.setEncoding("utf8");
      res.on("error", reject);
      res.on("data", chunk => {
        body += chunk;
        if (body.length > 1048576) res.destroy(Error("Oversized response"));
      });
      res.on("end", () => resolve(res.statusCode === 200 && type.test(res.headers["content-type"]) ? body : ""));
    });
    req.on("error", reject);
    req.on("socket", socket => socket.once("connect", () => {
      try { peer(name, pid, socket.localPort); req.end(); }
      catch (error) { req.destroy(error); }
    }));
  });
}

export function validPage(html) {
  const active = html.replace(/<!--[\s\S]*?-->|<(template|noscript|textarea|title)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
  const page = /<html\b[^>]*>([\s\S]*?)<\/html>/i.exec(active)?.[1] || "";
  const scripts = [...page.matchAll(/<script\s[^>]*>/gi)].map(([tag]) => tag)
    .filter(tag => /\stype=["']module["']/.test(tag));
  return page.match(/<div\s[^>]*\bid=["']root["']/gi)?.length === 1 &&
    ["/src/main.jsx", "/@vite/client"].every(src => scripts.some(tag =>
      /\ssrc=["']([^"'?]+)/.exec(tag)?.[1] === src));
}

async function httpReady(name, pid) {
  if (name === "server") {
    const data = JSON.parse(await get(name, pid, "/api/healthz/ready", /^application\/json\b/));
    return data?.success === true && data.status === "ready" && Object.keys(data).length === 2;
  }
  const html = await get(name, pid, "/", /^text\/html\b/);
  if (!validPage(html)) return false;
  const js = await get(name, pid, "/src/main.jsx", /^(text|application)\/javascript\b/);
  return spawnSync(node, [root + "/scripts/check-entry.cjs"], { input: js, env: base, timeout: 3000 }).status === 0;
}

async function ready(name, env, requireInit) {
  const id = env.SALONSATHI_LOCAL_RESOURCE_ID;
  const deadline = Date.now() + 30000;
  let reason = "waiting for listener";
  for (let pause = 100; Date.now() < deadline; pause = Math.min(1000, pause * 2)) {
    check(!interrupted, "Interrupted");
    check(live(current(name)), name + " exited. Check " + (started.get(name)?.log || "private logs"));
    if (listeners(name).length) {
      const pin = owned(name, id);
      let ok = false;
      if (infra.includes(name)) {
        const code = helper(env, name + "-probe", Math.max(1, deadline - Date.now()));
        check(code !== 3 || !requireInit, name + " requires explicit local:infra:init");
        if (code === 3) console.log(name, "initialization required");
        ok = code !== 4;
        reason = "database probe";
      } else {
        reason = "HTTP readiness";
        try { ok = await httpReady(name, pin.pid); }
        catch (error) { reason = error.code || error.name; }
      }
      if (ok) {
        check(owned(name, id).digest === pin.digest, name + " changed during readiness");
        console.log(name, "ready on", ports[name]);
        return pin.digest;
      }
    }
    await delay(pause);
  }
  throw Error(name + " timed out during " + reason);
}

async function run() {
  if (action === "setup") return setup();
  if (action === "stop") {
    const failures = [];
    for (const name of Object.keys(ports).reverse()) {
      try { await stop(name); } catch (error) { failures.push(name + " " + error.message); }
    }
    check(!failures.length, failures.join("\n"));
    return;
  }
  check(fs.existsSync(home), "Run npm run local:setup first");
  const env = environment();
  const id = env.SALONSATHI_LOCAL_RESOURCE_ID;
  if (["doctor", "status"].includes(action)) {
    if (action === "doctor") {
      for (const file of [node, "/usr/bin/mongod", "/usr/bin/redis-server"]) fs.accessSync(file, fs.constants.X_OK);
      console.log("Resource identity for index confirmation", id);
    }
    for (const name of Object.keys(ports)) {
      const data = current(name);
      const status = listeners(name).length ? "owned PID " + owned(name, id).pid :
        live(data) ? "running without listener" : data ? "stale record" : "stopped";
      console.log(name, ports[name], status);
    }
    return;
  }
  const apps = { server: ["server"], web: ["web"], dev: ["server", "web"] }[action];
  if (action === "indexes") {
    check(["plan", "verify", "apply --confirm=" + id + " --approve-session-ttl"].includes(flags.join(" ")),
      "Invalid index mode or missing approval");
  }
  const pins = new Map();
  const initialize = action.endsWith(":init");
  for (const name of action.startsWith("mongo") ? ["mongo"] : infra) {
    if (apps || action === "infra:start" || action === "mongo") await launch(name, env);
    if (initialize) helper(env, name + "-init");
    pins.set(name, await ready(name, env, !!apps || initialize || action === "indexes"));
  }
  if (action === "indexes") helper(env, "indexes", 120000);
  if (apps) {
    if (flags.length && live(current("server"))) await stop("server");
    for (const name of ["server", "web"]) {
      if (name === "web" && !apps.includes(name)) continue;
      if (apps.includes(name) || !listeners(name).length) await launch(name, env);
      pins.set(name, await ready(name, env, true));
    }
  }
  for (const [name, digest] of pins) check(owned(name, id).digest === digest, name + " changed during startup");
}

async function main() {
  process.umask(0o077);
  check(["setup", "doctor", "status", "stop", "mongo", "mongo:init", "infra:start", "infra:init",
    "indexes", "server", "web", "dev"].includes(action), "Unknown local command");
  check(action === "indexes" || !flags.length || (action === "server" && new Set(flags).size === flags.length &&
    flags.every(f => ["--local-smtp", "--public-booking"].includes(f))), "Unexpected arguments");
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  if (node !== process.execPath) {
    check(fs.existsSync(node), "Select Node " + version + " with nvm use");
    const child = spawn(node, process.argv.slice(1), { stdio: "inherit" });
    for (const sig of signals) process.on(sig, () => child.kill(sig));
    const [code] = await once(child, "exit");
    process.exitCode = code ?? 1;
    return;
  }
  for (const sig of signals) process.on(sig, () => { interrupted = true; });
  mkdir(path.dirname(home));
  secure(path.dirname(home), true);
  // Linux abstract sockets disappear on exit, including after a crash.
  const lock = net.createServer(socket => socket.destroy());
  const address = "\0salonsathi-" + binary(root).join("-");
  const deadline = Date.now() + 90000;
  for (;;) {
    try {
      lock.listen(address);
      await once(lock, "listening");
      break;
    } catch (error) {
      if (error.code !== "EADDRINUSE") throw error;
      check(!interrupted && Date.now() < deadline, "Another local command is running");
      await delay(200);
    }
  }
  let success = false;
  try {
    await run();
    success = !interrupted;
  } finally {
    if (!success) {
      for (const [name, { token }] of [...started].reverse()) {
        try { await stop(name, token); } catch (error) { console.error(error.message); }
      }
    }
    lock.close();
  }
  if (!success) return;
  const foreground = [...started].filter(([name]) => !infra.includes(name));
  for (const [name, { child }] of started) if (infra.includes(name)) child.unref();
  if (!foreground.length) return;
  console.log("Press Ctrl+C to stop", foreground.map(([name]) => name).join(" and "));
  while (!interrupted && foreground.every(([, { child }]) => child.exitCode === null && !child.signalCode)) {
    await delay(150);
  }
  for (const [name, { child, token }] of foreground.reverse()) {
    if (child.exitCode === null && !child.signalCode) child.kill("SIGTERM");
    if (child.exitCode === null && !child.signalCode) await once(child, "exit");
    if (current(name)?.token === token) fs.unlinkSync(record(name));
    if (!interrupted && child.exitCode) process.exitCode = child.exitCode;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => {
  console.error(error instanceof SyntaxError ? "Malformed local configuration" : error.message);
  process.exitCode = 1;
});
