const sessionGeneration = (value) => value ?? 0;

// MongoDB matches both explicit null and missing fields in this predicate.
const sessionGenerationFilter = (generation) => generation === 0 ? { $in: [0, null] } : generation;

function nextSessionGeneration(generation) {
  if (!Number.isSafeInteger(generation) || generation < 0 || generation === Number.MAX_SAFE_INTEGER) {
    throw new Error("Invalid account session generation.");
  }
  return generation + 1;
}

module.exports = { sessionGeneration, sessionGenerationFilter, nextSessionGeneration };
