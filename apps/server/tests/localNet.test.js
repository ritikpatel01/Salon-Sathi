const assert = require("node:assert/strict");
const test = require("node:test");
const guard = require("../scripts/local-net.cjs");

test("only opted-in Gmail SMTPS on port 465 is allowed through the isolated network guard", async () => {
  const keys = ["SALONSATHI_LOCAL_SMTP_ENABLED", "SMTP_HOST", "SMTP_PORT", "SMTP_SECURE"];
  const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  Object.assign(process.env, {
    SALONSATHI_LOCAL_SMTP_ENABLED: "true",
    SMTP_HOST: "smtp.gmail.com",
    SMTP_PORT: "465",
    SMTP_SECURE: "true",
  });
  try {
    const options = { host: "smtp.gmail.com", servername: "smtp.gmail.com", port: 465, family: 4 };
    assert.equal(guard.smtpTarget(options), true);
    assert.equal(guard.service(options), "smtp");
    assert.equal(guard.smtpTlsTarget(options), true);
    assert.equal(guard.smtpTlsTarget({ ...options, servername: "smtp.gmail.com", rejectUnauthorized: false }), false);
    assert.equal(guard.smtpTlsTarget({ ...options, servername: "other.example" }), false);
    assert.equal(guard.smtpTarget({ ...options, port: 587 }), false);
    assert.equal(guard.smtpTarget({ ...options, host: "other.example" }), false);
    assert.equal(guard.smtpTarget({ ...options, family: 6 }), false);
    assert.equal(guard.smtpTarget({ ...options, host: "142.250.72.14" }), true);
    assert.equal(guard.smtpTarget({ ...options, host: "smtp.gmail.com", lookup() {} }), true);
    assert.equal(guard.publicIpv4("127.0.0.1"), false);
    assert.equal(guard.publicIpv4("142.250.72.14"), true);
    assert.equal(guard.smtpGuardReason({ ...options, family: undefined }), "smtp-ipv4-required");

    // Nodemailer resolves the host, then passes this TLS-style object to
    // tls.connect / Socket.connect when it has multiple A/AAAA addresses.
    let acceptedOptions;
    const nodemailerLookup = (_host, lookupOptions, callback) => {
      if (lookupOptions.all) {
        callback(null, [
          { address: "2001:4860:4860::8888", family: 6 },
          { address: "142.250.72.14", family: 4 },
        ]);
      } else {
        callback(null, "2001:4860:4860::8888", 6);
      }
    };
    const nodemailerOptions = {
      host: "smtp.gmail.com", servername: "smtp.gmail.com", port: 465, family: 4,
      autoSelectFamily: true, autoSelectFamilyAttemptTimeout: 250,
      lookup: nodemailerLookup, rejectUnauthorized: true,
    };
    const socket = {
      destroyed: false, encrypted: true, authorized: true,
      remoteAddress: "142.250.72.14", remotePort: 465, localPort: 41000,
      emit() {}, rawListeners() { return []; }, destroy() { this.destroyed = true; },
    };
    const connect = guard.guardedConnect((value) => { acceptedOptions = value; return socket; }, () => {
      throw new Error("SMTP must not use local Mongo/Redis ownership attestation");
    });
    connect.call(socket, nodemailerOptions, () => {});
    assert.equal(acceptedOptions.family, 4);
    assert.equal(acceptedOptions.autoSelectFamily, false);
    socket.emit("connect");
    socket.emit("secureConnect");
    assert.equal(socket.destroyed, false);
    const address = await new Promise((resolve, reject) => {
      acceptedOptions.lookup("smtp.gmail.com", { family: 4 }, (error, value, family) => {
        if (error) reject(error);
        else resolve({ value, family });
      });
    });
    assert.deepEqual(address, { value: "142.250.72.14", family: 4 });
    const plainSocket = {
      destroyed: false, encrypted: false,
      emit() {}, rawListeners() { return []; }, destroy() { this.destroyed = true; },
    };
    assert.throws(() => connect.call(plainSocket, nodemailerOptions, () => {}), (error) =>
      error.code === "LOCAL_SMTP_GUARD_DENIED" && error.guardReason === "smtp-tls-socket-required");
    const unauthorizedSocket = {
      destroyed: false, encrypted: true, authorized: false,
      remoteAddress: "142.250.72.14", remotePort: 465, localPort: 41001,
      emit() {}, rawListeners() { return []; }, destroy(error) { this.destroyed = true; this.destroyError = error; },
    };
    connect.call(unauthorizedSocket, nodemailerOptions, () => {});
    unauthorizedSocket.emit("secureConnect");
    assert.equal(unauthorizedSocket.destroyed, true);
    assert.equal(unauthorizedSocket.destroyError.guardReason, "smtp-tls-peer-not-authorized");
    const secureOnlySocket = {
      destroyed: false, encrypted: true, authorized: true,
      remoteAddress: "142.250.72.14", remotePort: 465, localPort: 41002,
      emit() {}, rawListeners() { return []; }, destroy(error) { this.destroyed = true; this.destroyError = error; },
    };
    connect.call(secureOnlySocket, nodemailerOptions, () => {});
    secureOnlySocket.emit("ready");
    secureOnlySocket.emit("secureConnect");
    assert.equal(secureOnlySocket.destroyed, false);
    process.env.SALONSATHI_LOCAL_SMTP_ENABLED = "false";
    assert.equal(guard.smtpTarget(options), false);
  } finally {
    for (const key of keys) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  }
});

test("Nodemailer resolver calls use OS IPv4 lookup with its expected callback shapes", async () => {
  const keys = ["SALONSATHI_LOCAL_SMTP_ENABLED", "SMTP_HOST", "SMTP_PORT", "SMTP_SECURE"];
  const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  Object.assign(process.env, {
    SALONSATHI_LOCAL_SMTP_ENABLED: "true",
    SMTP_HOST: "smtp.gmail.com",
    SMTP_PORT: "465",
    SMTP_SECURE: "true",
  });
  const calls = [];
  class Resolver {
    resolve4(hostname, _options, callback) { callback(null, [`original-v4:${hostname}`]); }
    resolve6(hostname, _options, callback) { callback(null, [`original-v6:${hostname}`]); }
  }
  const fakeDns = {
    Resolver,
    lookup(hostname, options, callback) {
      calls.push({ hostname, options });
      if (options?.all) {
        callback(null, [
          { address: "142.250.72.14", family: 4 },
          { address: "2001:4860:4860::8888", family: 6 },
          { address: "10.1.2.3", family: 4 },
        ]);
      } else {
        callback(null, "142.250.72.14", 4);
      }
    },
  };
  try {
    guard.installSmtpDns(fakeDns);
    const resolver = new fakeDns.Resolver();
    const v4 = await new Promise((resolve, reject) => resolver.resolve4("smtp.gmail.com", (error, addresses) => error ? reject(error) : resolve(addresses)));
    const v6 = await new Promise((resolve, reject) => resolver.resolve6("smtp.gmail.com", (error, addresses) => error ? reject(error) : resolve(addresses)));
    assert.deepEqual(v4, ["142.250.72.14"]);
    assert.deepEqual(v6, []);
    const all = await new Promise((resolve, reject) => fakeDns.lookup("smtp.gmail.com", { all: true }, (error, addresses) => error ? reject(error) : resolve(addresses)));
    assert.deepEqual(all, [{ address: "142.250.72.14", family: 4 }]);
    const one = await new Promise((resolve, reject) => fakeDns.lookup("smtp.gmail.com", (error, address, family) => error ? reject(error) : resolve({ address, family })));
    assert.deepEqual(one, { address: "142.250.72.14", family: 4 });
    assert.equal(calls.length, 3);
    assert.ok(calls.every(({ hostname, options }) => hostname === "smtp.gmail.com" && options.family === 4));
    assert.equal(calls[0].options.all, true);
    assert.equal(calls[1].options.all, true);
    assert.equal(calls[2].options.all, true);
  } finally {
    for (const key of keys) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  }
});

test("Nodemailer resolveHostname completes through the opted-in OS IPv4 resolver", async () => {
  const keys = ["SALONSATHI_LOCAL_SMTP_ENABLED", "SMTP_HOST", "SMTP_PORT", "SMTP_SECURE"];
  const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const dns = require("node:dns");
  const originalLookup = dns.lookup;
  const calls = [];
  Object.assign(process.env, {
    SALONSATHI_LOCAL_SMTP_ENABLED: "true",
    SMTP_HOST: "smtp.gmail.com",
    SMTP_PORT: "465",
    SMTP_SECURE: "true",
  });
  dns.lookup = (hostname, options, callback) => {
    calls.push({ hostname, options });
    process.nextTick(callback, null, [
      { address: "142.250.72.14", family: 4 },
      { address: "10.1.2.3", family: 4 },
    ]);
  };
  try {
    guard.installSmtpDns(dns);
    const { resolveHostname } = require("../../../node_modules/nodemailer/dist/cjs/shared/index.js");
    const resolved = await new Promise((resolve, reject) => {
      resolveHostname({ host: "smtp.gmail.com", timeout: 8000 }, (error, value) => error ? reject(error) : resolve(value));
    });
    assert.deepEqual(resolved._addresses, ["142.250.72.14"]);
    assert.equal(resolved.servername, "smtp.gmail.com");
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], {
      hostname: "smtp.gmail.com", options: { family: 4, all: true },
    });
  } finally {
    dns.lookup = originalLookup;
    for (const key of keys) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  }
});
