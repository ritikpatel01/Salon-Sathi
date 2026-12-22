import assert from "node:assert/strict";
import test from "node:test";
import { exceedsPasswordByteLimit } from "./passwordPolicy.js";

test("credential forms check bytes before submission without truncating multibyte input", () => {
  for (const password of ["x".repeat(72), "é".repeat(36), "😀".repeat(18)]) {
    assert.equal(exceedsPasswordByteLimit(password), false);
    assert.equal(exceedsPasswordByteLimit(password + "x"), true);
  }
});
