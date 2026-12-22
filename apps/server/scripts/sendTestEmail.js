#!/usr/bin/env node
const path = require("node:path");

const run = async () => {
  if (process.argv.length !== 3 || process.argv[2] !== "--send-test-email") {
    process.stderr.write("Usage: node scripts/sendTestEmail.js --send-test-email\n");
    process.stderr.write("Configure EMAIL_TEST_RECIPIENT in apps/server/.env first.\n");
    process.exitCode = 2;
    return;
  }

  require("dotenv").config({ path: path.resolve(__dirname, "../.env"), quiet: true });
  const { sendTestEmail } = require("../src/services/emailService");
  const result = await sendTestEmail();
  process.stdout.write(`SMTP recipients accepted: ${result.acceptedCount}; rejected: ${result.rejectedCount}.\n`);
  if (result.success) {
    process.stdout.write("SMTP accepted the manual test message. Inbox delivery is not confirmed.\n");
    return;
  }

  process.stderr.write(`Test message was not accepted: ${result.error.message}\n`);
  if (result.error.code) process.stderr.write(`Code: ${result.error.code}\n`);
  if (result.error.diagnostic?.responseCode) process.stderr.write(`SMTP response: ${result.error.diagnostic.responseCode}\n`);
  if (result.error.diagnostic?.command) process.stderr.write(`SMTP command: ${result.error.diagnostic.command}\n`);
  process.exitCode = 1;
};

if (require.main === module) run().catch(() => {
  process.stderr.write("Manual test email failed before completion. Check sanitized server diagnostics.\n");
  process.exitCode = 1;
});
