"use strict";
// Loaded only by the native supervisor. The installed MongoDB and Redis drivers
// both open TCP sockets with net.createConnection(options).
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const owner = require("../../../scripts/local-owner.cjs");
const root = path.resolve(__dirname, "../../..");
const home = path.join(root, ".local/salonsathi");
const ports = { mongo: 27127, redis: 6397 };
const guardedDnsPrototypes = new WeakSet();

function ensure(value) {
  if (!value) throw Error("Local ownership check failed");
}

function publicIpv4(value) {
  if (!net.isIPv4(value)) return false;
  const [a, b] = value.split(".").map(Number);
  return a !== 0 && a !== 10 && a !== 127 && a < 224 &&
    !(a === 100 && b >= 64 && b <= 127) && !(a === 169 && b === 254) &&
    !(a === 172 && b >= 16 && b <= 31) && !(a === 192 && b === 168) &&
    !(a === 192 && b === 0) && !(a === 192 && b === 2) &&
    !(a === 198 && (b === 18 || b === 19 || b === 51)) && !(a === 203 && b === 0);
}

function smtpGuardReason(options, tls = false) {
  if (process.env.SALONSATHI_LOCAL_SMTP_ENABLED !== "true") return "smtp-opt-in-disabled";
  if (process.env.SMTP_HOST !== "smtp.gmail.com") return "smtp-host-not-approved";
  if (process.env.SMTP_PORT !== "465" || options?.port !== 465) return "smtp-port-not-approved";
  if (process.env.SMTP_SECURE !== "true") return "smtp-tls-required";
  const approvedHost = options?.host === "smtp.gmail.com" || publicIpv4(options?.host);
  const approvedLookup = options?.lookup === undefined ||
    (options.host === "smtp.gmail.com" && typeof options.lookup === "function");
  if (!approvedHost) return "smtp-resolved-host-not-approved";
  if (options.servername !== "smtp.gmail.com") return "smtp-servername-mismatch";
  if (options.family !== 4) return "smtp-ipv4-required";
  if (options.path || options.socket || options.fd != null || options.handle || options.localAddress) return "smtp-unsupported-socket-option";
  if (!approvedLookup) return "smtp-lookup-not-approved";
  if (tls && (options.rejectUnauthorized === false || typeof options.checkServerIdentity === "function")) {
    return "smtp-certificate-verification-required";
  }
  return null;
}

function guardError(reason) {
  const error = new Error("Managed local network guard refused the SMTP connection.");
  error.name = "LocalNetworkGuardError";
  error.code = "LOCAL_SMTP_GUARD_DENIED";
  error.guardReason = reason;
  return error;
}

function smtpTarget(options) {
  return smtpGuardReason(options) === null;
}

function smtpTlsTarget(options) {
  return smtpGuardReason(options, true) === null;
}

function smtpDnsEnabled(hostname) {
  return process.env.SALONSATHI_LOCAL_SMTP_ENABLED === "true" &&
    process.env.SMTP_HOST === "smtp.gmail.com" && process.env.SMTP_PORT === "465" &&
    process.env.SMTP_SECURE === "true" && hostname === "smtp.gmail.com";
}

function installSmtpDns(dnsModule = require("node:dns")) {
  const resolverPrototype = Object.getPrototypeOf(new dnsModule.Resolver());
  if (guardedDnsPrototypes.has(resolverPrototype)) return;
  const originalResolve4 = resolverPrototype.resolve4;
  const originalResolve6 = resolverPrototype.resolve6;
  const originalLookup = dnsModule.lookup;
  resolverPrototype.resolve4 = function resolve4(hostname, options, callback) {
    if (!smtpDnsEnabled(hostname)) return originalResolve4.call(this, hostname, options, callback);
    if (typeof options === "function") {
      callback = options;
      options = undefined;
    }
    return originalLookup.call(dnsModule, hostname, { family: 4, all: true }, (error, addresses) => {
      if (error) return callback(error);
      const ipv4 = (Array.isArray(addresses) ? addresses : [])
        .filter(item => item?.family === 4 && publicIpv4(item.address))
        .map(item => item.address);
      return callback(null, ipv4);
    });
  };
  resolverPrototype.resolve6 = function resolve6(hostname, options, callback) {
    if (!smtpDnsEnabled(hostname)) return originalResolve6.call(this, hostname, options, callback);
    if (typeof options === "function") callback = options;
    return process.nextTick(callback, null, []);
  };
  dnsModule.lookup = function lookup(hostname, options, callback) {
    if (!smtpDnsEnabled(hostname)) return originalLookup.call(this, hostname, options, callback);
    if (typeof options === "function") {
      callback = options;
      options = {};
    }
    const all = options?.all === true;
    return originalLookup.call(this, hostname, { ...options, family: 4, all: true }, (error, addresses) => {
      if (error) return callback(error);
      const ipv4 = (Array.isArray(addresses) ? addresses : [])
        .filter(item => item?.family === 4 && publicIpv4(item.address));
      if (all) return callback(null, ipv4);
      if (!ipv4.length) return callback(guardError("smtp-no-approved-ipv4-address"));
      return callback(null, ipv4[0].address, 4);
    });
  };
  guardedDnsPrototypes.add(resolverPrototype);
}

function service(options) {
  if (smtpTarget(options)) return "smtp";
  if (options?.host === "smtp.gmail.com" || options?.servername === "smtp.gmail.com" || options?.port === 465) {
    throw guardError(smtpGuardReason(options) || "smtp-target-not-approved");
  }
  ensure(options?.host === "127.0.0.1" && !options.path && !options.socket &&
    options.fd == null && !options.handle && !options.tls && !options.lookup &&
    (!options.localAddress || options.localAddress === "127.0.0.1"));
  const name = Object.keys(ports).find(key => ports[key] === options.port);
  ensure(name);
  return name;
}


function attest(name, port = 0) {
  const proof = JSON.parse(process.env.SALONSATHI_PROOF || "{}")[name];
  ensure(ports[name] && Number.isSafeInteger(proof?.fd) && proof.fd >= 3 &&
    /^[a-f0-9]{64}$/.test(proof.digest) && Number.isInteger(port));
  const id = process.env.SALONSATHI_LOCAL_RESOURCE_ID;
  // An inherited open procfs directory stays bound to the original process.
  const verify = () => {
    ensure(owner.storage() === id);
    const dir = "/proc/self/fd/" + proof.fd;
    ensure(fs.readlinkSync(dir) === "/proc/" + proof.pid);
    fs.statSync(dir + "/stat");
    const current = owner.owned(name, id);
    ensure(current.pid === proof.pid && current.digest === proof.digest);
  };
  verify();
  if (port) {
    owner.peer(name, proof.pid, port);
    verify();
  }
  return proof.pid;
}

// Gate event dispatch itself. Destroying a socket inside a connect listener
// would still dispatch the remaining listeners for that event.
const tracked = new WeakSet();
function gate(socket, options, verify) {
  const name = service(options);
  if (name === "smtp") {
    if (socket.destroyed || socket.encrypted !== true || tracked.has(socket)) {
      throw guardError("smtp-tls-socket-required");
    }
  } else {
    ensure(!socket.destroyed && !socket.encrypted && !tracked.has(socket));
  }
  if (name !== "smtp") verify(name);
  tracked.add(socket);
  let state = "pending";
  const emit = socket.emit;
  socket.emit = function (event, ...args) {
    // A TLSSocket can emit its inherited TCP "ready" event before its TLS
    // handshake has completed. Only release SMTP listeners after secureConnect.
    if (name === "smtp" && event === "ready") return false;
    if (event === "error" || event === "close") state = "closed";
    if (event === "connect" || event === "ready" || event === "secureConnect") {
      if (state === "closed" || socket.destroyed) return false;
      try {
        if (event === "connect") {
          if (name === "smtp") {
            if (state !== "pending") throw guardError("smtp-duplicate-connect-event");
            if (!publicIpv4(socket.remoteAddress)) throw guardError("smtp-peer-not-public-ipv4");
            if (socket.remotePort !== 465 || !socket.localPort) throw guardError("smtp-peer-port-mismatch");
            const reason = smtpGuardReason(options);
            if (reason) throw guardError(reason);
          } else {
            ensure(state === "pending" && socket.remoteAddress === "127.0.0.1" &&
              socket.remotePort === ports[name] && socket.localPort);
            verify(name, socket.localPort);
          }
          ensure(!socket.destroyed);
          state = "accepted";
        } else if (name === "smtp") {
          if (event !== "secureConnect" || (state !== "pending" && state !== "accepted")) {
            throw guardError("smtp-tls-handshake-state-invalid");
          }
          if (!publicIpv4(socket.remoteAddress)) throw guardError("smtp-peer-not-public-ipv4");
          if (socket.remotePort !== 465 || !socket.localPort) throw guardError("smtp-peer-port-mismatch");
          const reason = smtpGuardReason(options);
          if (reason) throw guardError(reason);
          if (socket.authorized !== true) throw guardError("smtp-tls-peer-not-authorized");
          state = "accepted";
        } else {
          ensure(event === "ready" && state === "accepted");
        }
      } catch (error) {
        state = "closed";
        socket.destroy(name === "smtp"
          ? (error?.name === "LocalNetworkGuardError" ? error : guardError("smtp-peer-verification-failed"))
          : Error("Rejected local TCP peer"));
        return false;
      }
      // Preserve order and once wrappers, but stop if an earlier handler
      // destroyed the socket. Error and close still use normal dispatch.
      const handlers = socket.rawListeners(event);
      for (const handler of handlers) {
        if (state !== "accepted" || socket.destroyed) break;
        handler.apply(socket, args);
      }
      return handlers.length > 0;
    }
    return emit.call(this, event, ...args);
  };
}

function guardedConnect(original, verify) {
  return function guarded(...args) {
    // Node 24 factories pass their normalized [options, callback] here.
    const listForm = Array.isArray(args[0]);
    let options = listForm ? args[0][0] : args[0];
    if (smtpTarget(options) && typeof options.lookup === "function") {
      const lookup = options.lookup;
      const guardedLookup = (hostname, lookupOptions, callback) => {
        if (hostname !== "smtp.gmail.com") return callback(guardError("smtp-lookup-host-mismatch"));
        lookup(hostname, { ...lookupOptions, family: 4, all: true }, (error, results, family) => {
          if (error) return callback(error);
          const addresses = Array.isArray(results) ? results : [{ address: results, family }];
          const ipv4 = addresses.filter(item => item?.family === 4 && publicIpv4(item.address));
          if (!ipv4.length) return callback(guardError("smtp-no-approved-ipv4-address"));
          if (lookupOptions?.all) return callback(null, ipv4);
          return callback(null, ipv4[0].address, 4);
        });
      };
      options = { ...options, family: 4, autoSelectFamily: false, lookup: guardedLookup };
      if (listForm) args[0] = [options, ...args[0].slice(1)];
      else args[0] = options;
    }
    gate(this, options, verify);
    return original.apply(this, args);
  };
}

function install() {
  const tls = require("node:tls");
  if (!installed) {
    const connect = guardedConnect(net.Socket.prototype.connect, attest);
    const factory = function guarded(options, ...args) {
      service(options);
      const socket = netFactory.call(net, options, ...args);
      if (!tracked.has(socket)) {
        socket.destroy();
        throw Error("Unsupported Node TCP factory");
      }
      return socket;
    };
    const tlsFactory = tls.connect;
    const guardedTLS = function guardedTLS(options, ...args) {
      const reason = smtpGuardReason(options, true);
      if (reason) throw guardError(reason);
      return tlsFactory.call(tls, options, ...args);
    };
    installed = { connect, factory, guardedTLS };
    if (process.env.SALONSATHI_LOCAL_SMTP_ENABLED === "true") installSmtpDns();
    net.Socket.prototype.connect = connect;
    net.createConnection = net.connect = factory;
    tls.connect = guardedTLS;
  }
  ensure(net.Socket.prototype.connect === installed.connect && net.connect === installed.factory &&
    net.createConnection === installed.factory && tls.connect === installed.guardedTLS);
}

const netFactory = net.createConnection;
let installed;
if (process.env.SALONSATHI_PROOF) install();
module.exports = { home, ensure, attest, service, smtpTarget, smtpTlsTarget, smtpGuardReason,
  guardError, publicIpv4, installSmtpDns, install, guardedConnect };
