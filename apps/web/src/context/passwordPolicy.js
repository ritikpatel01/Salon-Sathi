export const exceedsPasswordByteLimit = (password) => new TextEncoder().encode(password).length > 72;
