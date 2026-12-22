import assert from "node:assert/strict";
import test from "node:test";
import { dashboardMessage, languageOptions } from "./dashboardMessages.js";

test("dashboard dictionaries translate supported Settings and account sections with English fallback", () => {
  for (const language of ["en", "ne", "hi"]) {
    assert.notEqual(dashboardMessage(language, "businessProfile"), "businessProfile");
    assert.notEqual(dashboardMessage(language, "currentPassword"), "currentPassword");
    assert.notEqual(dashboardMessage(language, "appointmentsReport"), "appointmentsReport");
  }
  assert.equal(dashboardMessage("unsupported", "languagePreferences"), "Language Preferences");
  assert.equal(dashboardMessage("ne", "missingEntry"), "missingEntry");
});

test("dashboard translations preserve dynamic values and expose the supported language choices", () => {
  assert.equal(dashboardMessage("ne", "welcome", { name: "Fixture Owner" }), "स्वागत छ, Fixture Owner 👋");
  assert.deepEqual(languageOptions.map(({ value }) => value), ["en", "ne", "hi"]);
});

test("salon onboarding strings are available in each supported language", () => {
  for (const language of ["en", "ne", "hi"]) {
    for (const key of ["onboardingTitle", "onboardingSalonStep", "onboardingHours", "onboardingServiceStep", "onboardingSaveService", "day_monday"]) {
      assert.notEqual(dashboardMessage(language, key), key, `${language} is missing ${key}`);
    }
  }
  assert.equal(dashboardMessage("unsupported", "onboardingTitle"), "Set up your salon");
});
