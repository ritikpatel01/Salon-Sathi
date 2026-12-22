"use strict";
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");

const COMPILER = "/usr/bin/cc";
const FLAGS = Object.freeze(["-std=c11", "-O2", "-fPIE", "-pie", "-fstack-protector-strong",
  "-D_FORTIFY_SOURCE=2", "-Wformat", "-Wformat-security", "-Werror=format-security", "-Wall", "-Wextra"]);
const SOURCE = path.join(__dirname, "local-kernel.c");
const MANIFEST = "manifest.json";

function sha256(bytes) { return crypto.createHash("sha256").update(bytes).digest("hex"); }
function refuse(message) { throw new Error("Local kernel helper refused: " + message); }
function execFile(file, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { shell: false, stdio: ["ignore", "pipe", "pipe"], env: { PATH: "/usr/bin:/bin", LC_ALL: "C" } });
    const out = [], err = [];
    let size = 0;
    let overflow = false;
    for (const [stream, chunks] of [[child.stdout, out], [child.stderr, err]]) {
      stream.on("data", chunk => {
        size += chunk.length;
        if (size > 65536) overflow = true;
        else if (!overflow) chunks.push(chunk);
      });
    }
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (overflow) return reject(new Error("helper compiler output too large"));
      if (code !== 0) return reject(new Error("command failed (" + (signal || code) + ")"));
      resolve({ stdout: Buffer.concat(out), stderr: Buffer.concat(err) });
    });
  });
}
function privateDirectory(dir, create = false) {
  if (create) fs.mkdirSync(dir, { mode: 0o700 });
  const info = fs.lstatSync(dir);
  if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid() || (info.mode & 0o777) !== 0o700)
    refuse("tool directory must be owned and mode 0700");
}
function fileInfo(file, mode) {
  const info = fs.lstatSync(file);
  if (!info.isFile() || info.isSymbolicLink() || info.uid !== process.getuid() || (info.mode & 0o777) !== mode)
    refuse("artifact file ownership or permissions mismatch");
  return info;
}
function machine(bytes) {
  if (bytes.length < 20 || bytes[0] !== 0x7f || bytes.toString("ascii", 1, 4) !== "ELF" || bytes[5] !== 1)
    refuse("helper is not a little-endian ELF executable");
  const expected = ({ x64: 62, arm64: 183 })[process.arch];
  if (!expected || bytes.readUInt16LE(18) !== expected) refuse("unsupported helper architecture");
}
function under(root, target) {
  const rel = path.relative(root, target);
  if (!rel || rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) refuse("artifact directory outside project root");
}
function validateToolPath(root, target) {
  under(root, target);
  let current = root;
  const rootInfo = fs.lstatSync(root);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink() || rootInfo.uid !== process.getuid())
    refuse("checkout root ownership or type mismatch");
  for (const part of path.relative(root, target).split(path.sep)) {
    current = path.join(current, part);
    if (!fs.existsSync(current)) {
      if (current !== target) refuse("tool directory parent is missing");
      fs.mkdirSync(current, { mode: 0o700 });
      continue;
    }
    const info = fs.lstatSync(current);
    if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid())
      refuse("tool directory path contains an unowned or linked directory");
  }
}
async function compilerIdentity() {
  const st = fs.lstatSync(COMPILER);
  if (!(st.isFile() || st.isSymbolicLink())) refuse("fixed compiler path unavailable");
  const real = fs.realpathSync(COMPILER);
  if (!real.startsWith("/usr/bin/")) refuse("compiler resolves outside /usr/bin");
  const result = await execFile(COMPILER, ["--version"]);
  const first = result.stdout.toString("utf8").split("\n", 1)[0];
  const gcc = /^cc \(.*\) ([0-9]+)\./i.exec(first);
  const named = /^(?:[A-Za-z0-9_.+-]+ )?(gcc|clang) version ([0-9]+)\./i.exec(first);
  const compilerName = named?.[1]?.toLowerCase() || (gcc ? "gcc" : null);
  const major = Number(named?.[2] || gcc?.[1]);
  if (!compilerName || (compilerName === "gcc" && major < 10) || (compilerName === "clang" && major < 12))
    refuse("unsupported compiler identity");
  return { path: COMPILER, real, firstLine: first };
}
function metadata(dir) {
  privateDirectory(dir);
  const source = fs.readFileSync(SOURCE);
  const compiler = null;
  return { sourceDigest: sha256(source), compiler, flags: FLAGS, arch: process.arch, platform: process.platform };
}
function verifyArtifact(dir, expected) {
  privateDirectory(dir);
  const artifact = path.join(dir, "local-kernel");
  const manifestPath = path.join(dir, MANIFEST);
  fileInfo(artifact, 0o700);
  fileInfo(manifestPath, 0o600);
  const bytes = fs.readFileSync(artifact);
  machine(bytes);
  const doc = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (doc.format !== 1 || doc.sourceDigest !== expected.sourceDigest ||
      JSON.stringify(doc.flags) !== JSON.stringify(FLAGS) || doc.arch !== process.arch ||
      doc.platform !== process.platform || doc.artifactDigest !== sha256(bytes) ||
      JSON.stringify(doc.compiler) !== JSON.stringify(expected.compiler)) refuse("artifact manifest mismatch");
  return artifact;
}
async function build({ root, toolDir }) {
  if (process.platform !== "linux" || process.getuid() == null) refuse("Linux user process required");
  root = fs.realpathSync(root);
  toolDir = path.resolve(toolDir);
  validateToolPath(root, toolDir);
  privateDirectory(toolDir);
  const compiler = await compilerIdentity();
  const sourceDigest = sha256(fs.readFileSync(SOURCE));
  const expected = { sourceDigest, compiler, flags: FLAGS, arch: process.arch, platform: process.platform };
  if (fs.existsSync(path.join(toolDir, "local-kernel")) || fs.existsSync(path.join(toolDir, MANIFEST)))
    return verifyArtifact(toolDir, expected);
  const stage = fs.mkdtempSync(path.join(toolDir, ".build-"));
  fs.chmodSync(stage, 0o700);
  try {
    const staged = path.join(stage, "local-kernel");
    await execFile(COMPILER, [...FLAGS, SOURCE, "-o", staged]);
    fs.chmodSync(staged, 0o700);
    fileInfo(staged, 0o700);
    const bytes = fs.readFileSync(staged);
    machine(bytes);
    if (sha256(fs.readFileSync(SOURCE)) !== sourceDigest) refuse("source changed during build");
    const doc = { format: 1, sourceDigest, compiler, flags: FLAGS, arch: process.arch,
      platform: process.platform, artifactDigest: sha256(bytes) };
    fs.writeFileSync(path.join(stage, MANIFEST), JSON.stringify(doc) + "\n", { mode: 0o600, flag: "wx" });
    fs.chmodSync(path.join(stage, MANIFEST), 0o600);
    // Hard-link publication is atomic and refuses an existing destination.
    fs.linkSync(staged, path.join(toolDir, "local-kernel"));
    fs.linkSync(path.join(stage, MANIFEST), path.join(toolDir, MANIFEST));
    return verifyArtifact(toolDir, expected);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}
module.exports = { COMPILER, FLAGS, SOURCE, build, verifyArtifact, machine, compilerIdentity, privateDirectory };
