import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { inspectData, readRecord, smtp, validPage } from "./local.mjs";
import owner from "./local-owner.cjs";

function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "salonsathi-unit-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("absent, malformed, exited and reused PIDs cannot authorize a signal", t => {
  const file = temporary(t) + "/server.json";
  assert.equal(readRecord(file), null);
  fs.writeFileSync(file, "{");
  assert.equal(readRecord(file), null);
  const self = { pid: process.pid, start: owner.birth(process.pid), boot: owner.boot };
  fs.writeFileSync(file, JSON.stringify(self));
  assert.ok(owner.live(readRecord(file)));
  assert.equal(owner.live({ ...self, start: "0" }), false);
  assert.equal(owner.live({ ...self, boot: "previous" }), false);
  assert.equal(owner.live({ ...self, pid: 99999999 }), false);
  assert.equal(owner.live({ ...self, pid: -1 }), false);
});

test("unsafe PID and storage links are refused", t => {
  const dir = temporary(t);
  fs.writeFileSync(dir + "/data", "{}");
  inspectData(dir);
  fs.symlinkSync("data", dir + "/web.json");
  assert.throws(() => readRecord(dir + "/web.json"));
  assert.throws(() => inspectData(dir));
});

test("only approved SMTP values reach the isolated server", t => {
  const file = temporary(t) + "/settings";
  const text = `JWT_SECRET=ignored
export SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=user
SMTP_FROM='Sample <user@example.org>' # comment
SMTP_PASS="ab cd ef"`;
  fs.writeFileSync(file, text, { mode: 0o600 });
  assert.deepEqual(smtp(file), { SMTP_HOST: "smtp.gmail.com", SMTP_PORT: "465",
    SMTP_SECURE: "true", SMTP_USER: "user", SMTP_FROM: "Sample <user@example.org>",
    SMTP_PASS: "abcdef", SALONSATHI_LOCAL_SMTP_ENABLED: "true" });
  for (const invalid of [text + "\nSMTP_PASS=duplicate", text.replace("465", "0"),
    text.replace("true", "1"), text.slice(0, -1), ""]) {
    fs.writeFileSync(file, invalid);
    assert.throws(() => smtp(file));
  }
  fs.chmodSync(file, 0o644);
  assert.throws(() => smtp(file));
});

test("Vite page needs one root and both active module scripts", () => {
  const page = '<html><div id="root"></div><script type="module" src="/@vite/client"></script>' +
    '<script type="module" src="/src/main.jsx?t=1"></script></html>';
  assert.ok(validPage(page));
  for (const bad of [page.replace("module", "text"), page.replace("main.jsx", "other.jsx"),
    page.replace("</html>", ""), page.replace("<div", '<div id="root"></div><div'),
    "<template>" + page + "</template>"]) assert.equal(validPage(bad), false);
});

test("all local npm commands use the Node launcher", () => {
  const { scripts } = JSON.parse(fs.readFileSync(owner.root + "/package.json"));
  for (const [key, value] of Object.entries(scripts)) {
    assert.doesNotMatch(value, /python/i);
    if (key.startsWith("local:")) assert.equal(value, "node scripts/local.mjs " + key.slice(6));
  }
});
