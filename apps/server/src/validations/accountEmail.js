const { z } = require("zod");

// Keep the syntax and length range accepted by existing account creation and sign-in.
const accountEmail = z.string().trim().email("Please provide a valid email address").toLowerCase();

module.exports = accountEmail;
