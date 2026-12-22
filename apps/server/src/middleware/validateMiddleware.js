
const validate = (schema) => {
  return (req, res, next) => {
    const result = schema.safeParse(req.body);

    // If validation fails
    if (!result.success) {
      return res.status(400).json({
        success: false,
        message: "Validation failed",
        errors: result.error.issues.map((issue) => ({
          field: issue.path.join("."),
          message: issue.message,
        })),
      });
    }

    // Replace request body with validated data
    req.body = result.data;

    // Continue to the next middleware or controller
    next();
  };
};

module.exports = validate;
