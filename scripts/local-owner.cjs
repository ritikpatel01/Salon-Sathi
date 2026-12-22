"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { isDeepStrictEqual: equal } = require("node:util");

const root = path.resolve(__dirname, "..");
const home = path.join(root, ".local/salonsathi");
const ports = { mongo: 27127, redis: 6397, server: 5000, web: 5173 };
const infra = ["mongo", "redis"];
const read = file => fs.readFileSync(file, "utf8");
const record = name => path.join(home, name + ".json");
const boot = read("/proc/sys/kernel/random/boot_id");
const redisConfig = `bind 127.0.0.1
port 6397
protected-mode yes
daemonize no
set-proc-title no
dir ${JSON.stringify(path.join(home, "redis"))}
appendonly yes
appendfsync always
databases 1
enable-debug-command no
enable-module-command no
enable-protected-configs no
`;

function check(ok, message) {
  if (!ok) throw Error(message);
}

function secure(file, directory = false) {
  const s = fs.lstatSync(file);
  check(s.uid === process.getuid() && (directory
    ? s.isDirectory() && (s.mode & 0o7777) === 0o700
    : s.isFile() && s.nlink === 1 && (s.mode & 0o7777) === 0o600), "Unsafe permissions on " + file);
  return [s.dev, s.ino];
}

function privateText(file) {
  secure(file);
  return read(file);
}

function directories(base) {
  return Object.fromEntries([".", "config", ...infra].map(n => [n, secure(path.join(base, n), true)]));
}

function storage(base = home, resource) {
  secure(path.dirname(base), true);
  secure(base, true);
  const data = JSON.parse(privateText(path.join(base, "ownership.json")));
  check(data.root === root && data.home === home && /^ss_local_[a-f0-9]{32}$/.test(data.identity),
    "Wrong local project or resource identity");
  const names = resource ? [".", ...(infra.includes(resource) ? [resource] : []),
    ...(resource === "redis" ? ["config"] : [])] : [".", "config", ...infra];
  for (const name of names) {
    check(equal(secure(path.join(base, name), true), data.directories[name]), "Storage changed: " + name);
  }
  if (!resource || resource === "redis") {
    check(privateText(path.join(base, "config/redis.conf")) === redisConfig, "Unexpected Redis configuration");
  }
  return data.identity;
}

function command(name, id, node) {
  switch (name) {
    case "mongo": return ["/usr/bin/mongod", "--bind_ip", "127.0.0.1", "--port", "27127",
      "--nounixsocket", "--dbpath", home + "/mongo", "--replSet", id];
    case "redis": return ["/usr/bin/redis-server", home + "/config/redis.conf"];
    case "server": return [node, "--require", root + "/apps/server/scripts/local-net.cjs",
      root + "/apps/server/src/server.js", "--isolated"];
    case "web": return [node, root + "/node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", "5173", "--strictPort"];
    default: throw Error("Unknown local service");
  }
}

function binary(file) {
  const { dev, ino } = fs.statSync(file);
  return [dev, ino];
}

function birth(pid) {
  const stat = read("/proc/" + pid + "/stat");
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return fields[0] === "Z" ? null : fields[19];
}

function live(data) {
  if (!Number.isSafeInteger(data?.pid) || data.pid <= 1 || data.boot !== boot || !data.start) return false;
  try { return birth(data.pid) === data.start; }
  catch (error) {
    if (error.code === "ENOENT" || error.code === "ESRCH") return false;
    throw error;
  }
}

function rows(table) {
  return read("/proc/net/" + table).trim().split("\n").slice(1).map(line => line.trim().split(/\s+/));
}

function listeners(name) {
  const tcp6 = fs.existsSync("/proc/net/tcp6") ? rows("tcp6") : [];
  return rows("tcp").concat(tcp6).filter(row => row[3] === "0A" &&
    parseInt(row[1].split(":")[1], 16) === ports[name]);
}

function ownsSocket(pid, inode) {
  const dir = "/proc/" + pid + "/fd/";
  return fs.readdirSync(dir).some(fd => {
    try { return fs.readlinkSync(dir + fd) === "socket:[" + inode + "]"; }
    catch (error) { if (error.code !== "ENOENT") throw error; return false; }
  });
}

function peer(name, pid, clientPort) {
  const address = port => "0100007F:" + port.toString(16).toUpperCase().padStart(4, "0");
  const deadline = performance.now() + 750;
  const wait = new Int32Array(new SharedArrayBuffer(4));
  do {
    const row = rows("tcp").find(r => r[1] === address(ports[name]) && r[2] === address(clientPort)
      && r[3] === "01" && r[9] !== "0");
    if (row) return check(ownsSocket(pid, row[9]), "Wrong TCP peer for " + name);
    Atomics.wait(wait, 0, 0, 10);
  } while (performance.now() < deadline);
  throw Error("Unverified TCP peer for " + name);
}

function owned(name, id, listening = true) {
  const raw = privateText(record(name));
  const data = JSON.parse(raw);
  const { pid, token, node } = data;
  const proc = "/proc/" + pid;
  check(live(data) && data.identity === id && /^[a-f0-9]{48}$/.test(token), "Stale ownership for " + name);
  if (!infra.includes(name)) {
    check(path.isAbsolute(node) && path.basename(node) === "node" && equal(binary(node), data.binary),
      "Node executable changed");
  }
  const args = command(name, id, node);
  check(fs.statSync(proc).uid === process.getuid() && equal(binary(proc + "/exe"), binary(args[0]))
    && read(proc + "/cmdline") === args.join("\0") + "\0"
    && read(proc + "/environ").split("\0").includes("SALONSATHI_OWNER=" + token),
    "Unverified process for " + name);
  let inode;
  if (listening) {
    const sockets = listeners(name);
    inode = sockets[0]?.[9];
    check(sockets.length === 1 && sockets[0][1].startsWith("0100007F:") && ownsSocket(pid, inode),
      "Unverified listener for " + name);
  }
  check(live(data), "Process changed for " + name);
  return { pid, digest: createHash("sha256").update(raw + ":" + inode).digest("hex") };
}

module.exports = { root, home, ports, infra, record, boot, redisConfig, check, secure, privateText,
  directories, storage, command, binary, birth, live, listeners, peer, owned };
