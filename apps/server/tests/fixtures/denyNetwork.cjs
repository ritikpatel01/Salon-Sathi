// Loaded before offline suites. Record attempts even if the caller catches the exception.
const attempts = [];
const deny = name => () => { attempts.push(name); throw new Error("Offline boundary: " + name); };
for (const [target, keys] of [
  [require("node:net").Socket.prototype, ["connect"]],
  [require("node:dgram").Socket.prototype, ["send", "connect"]],
  [require("node:dns"), ["lookup", "resolve", "resolveSrv", "resolveTxt"]],
  [require("node:dns").promises, ["lookup", "resolve", "resolveSrv", "resolveTxt"]],
  [globalThis, ["fetch"]],
]) for (const key of keys) target[key] = deny(key);
process.on("exit", () => {
  if (attempts.length) {
    console.error("Prohibited network attempts", attempts.length);
    process.exitCode = 1;
  }
});
