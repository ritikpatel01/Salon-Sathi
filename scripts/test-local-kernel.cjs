"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const manager = require("./local-kernel.cjs");

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "salonsathi-kernel-test-"));
  fs.chmodSync(dir, 0o700);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function run(bin, args, input) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { shell: false, stdio: ["pipe", "pipe", "pipe"], env: { PATH: "/usr/bin:/bin" } });
    const out = [], err = [];
    child.stdout.on("data", b => out.push(b));
    child.stderr.on("data", b => err.push(b));
    child.stdin.on("error", () => {});
    child.once("error", reject);
    child.once("close", code => resolve({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(err), child }));
    if (input !== undefined) child.stdin.end(input);
  });
}
async function built(t) {
  const root = temp(t), toolDir = path.join(root, "tool");
  const bin = await manager.build({ root, toolDir });
  return { root, toolDir, bin };
}

test("managed build publishes private, architecture-matched artifact and manifest", async t => {
  const { toolDir, bin } = await built(t);
  assert.equal(fs.statSync(toolDir).mode & 0o777, 0o700);
  assert.equal(fs.statSync(bin).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(toolDir, "manifest.json")).mode & 0o777, 0o600);
  assert.equal(manager.verifyArtifact(toolDir, {
    sourceDigest: require("node:crypto").createHash("sha256").update(fs.readFileSync(manager.SOURCE)).digest("hex"),
    compiler: JSON.parse(fs.readFileSync(path.join(toolDir, "manifest.json"), "utf8")).compiler,
    flags: manager.FLAGS, arch: process.arch, platform: process.platform,
  }), bin);
  assert.equal((await run(bin, ["xattr-get", "/definitely/missing"])).code, 1);
});

test("pidfd signaling terminates only the referenced synthetic child", async t => {
  const { bin } = await built(t);
  const child = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { stdio: "ignore" });
  t.after(() => { if (child.exitCode === null) child.kill("SIGKILL"); });
  await new Promise(resolve => child.once("spawn", resolve));
  const exited = new Promise(resolve => child.once("exit", resolve));
  const result = await run(bin, ["signal", String(child.pid), "15"], "");
  assert.equal(result.code, 0);
  await exited;
  assert.equal(child.signalCode, "SIGTERM");
  assert.equal((await run(bin, ["signal", "99999999", "15"], "")).code, 1);
});

test("gate blocks before release, inherits designated pidfd and execs in the same PID", async t => {
  const { bin } = await built(t);
  const child = spawn(bin, ["gate", "--pidfd", `${process.pid}:64`, "--", "/usr/bin/readlink", "/proc/self/fd/64", "/proc/self"],
    { stdio: ["pipe", "pipe", "pipe"] });
  let output = "", errors = "";
  child.stdout.on("data", b => { output += b; });
  child.stderr.on("data", b => { errors += b; });
  await new Promise(resolve => child.once("spawn", resolve));
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(output, "");
  child.stdin.end("1");
  await new Promise((resolve, reject) => child.once("close", code => code === 0 ? resolve() : reject(Error("gate exit " + code + ": " + errors))));
  assert.notEqual(output, "", "gate target did not write output: " + errors);
  assert.deepEqual(output.trim().split("\n"), ["anon_inode:[pidfd]", String(child.pid)]);
  assert.ok(Number.isInteger(child.pid));
});

test("flock is exclusive and released when helper control pipe closes", async t => {
  const { bin, root } = await built(t);
  const first = spawn(bin, ["lock", root], { stdio: ["pipe", "ignore", "pipe"] });
  await new Promise(resolve => first.once("spawn", resolve));
  const second = await run(bin, ["lock", root], "");
  assert.equal(second.code, 1);
  first.stdin.end();
  await new Promise(resolve => first.once("close", resolve));
  assert.equal((await run(bin, ["lock", root], "")).code, 0);
});

test("xattrs use the fixed project key and create-only refuses replacement", async t => {
  const { bin, root } = await built(t);
  const target = path.join(root, "directory");
  fs.mkdirSync(target, { mode: 0o700 });
  assert.equal((await run(bin, ["xattr-create", target, "ss_local_test/mongo"], "")).code, 0);
  assert.equal((await run(bin, ["xattr-get", target], "")).stdout.toString(), "ss_local_test/mongo");
  assert.equal((await run(bin, ["xattr-create", target, "replacement"], "")).code, 1);
  const link = path.join(root, "link"); fs.symlinkSync(target, link);
  assert.equal((await run(bin, ["xattr-set", link, "bad"], "")).code, 1);
});

test("renameat2 no-replace publishes absent paths and preserves existing destinations", async t => {
  const { bin, root } = await built(t);
  const from = path.join(root, "from"), to = path.join(root, "to");
  fs.writeFileSync(from, "source", { mode: 0o600 });
  assert.equal((await run(bin, ["rename-noreplace", from, to], "")).code, 0);
  assert.equal(fs.readFileSync(to, "utf8"), "source");
  fs.writeFileSync(from, "second");
  assert.equal((await run(bin, ["rename-noreplace", from, to], "")).code, 1);
  assert.equal(fs.readFileSync(to, "utf8"), "source");
  assert.equal(fs.readFileSync(from, "utf8"), "second");
});

test("artifact tampering, permissions, manifest mismatch and unsupported ELF fail closed", async t => {
  const { toolDir, bin } = await built(t);
  const manifest = path.join(toolDir, "manifest.json");
  const doc = JSON.parse(fs.readFileSync(manifest, "utf8"));
  doc.sourceDigest = "0".repeat(64);
  fs.writeFileSync(manifest, JSON.stringify(doc)); fs.chmodSync(manifest, 0o600);
  assert.throws(() => manager.verifyArtifact(toolDir, { ...doc, sourceDigest:"1".repeat(64) }), /manifest mismatch/);
  fs.writeFileSync(bin, "not elf"); fs.chmodSync(bin, 0o700);
  assert.throws(() => manager.machine(fs.readFileSync(bin)), /ELF/);
  assert.throws(() => manager.privateDirectory(path.dirname(os.tmpdir())), /mode 0700/);
});

test("build refuses a tool directory outside the requested checkout", async t => {
  const root = temp(t), elsewhere = temp(t);
  await assert.rejects(manager.build({ root, toolDir: elsewhere }), /outside project root/);
});
