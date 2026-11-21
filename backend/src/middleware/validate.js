/**
 * Validates parts of the request against Zod schemas BEFORE the controller runs.
 *
 *   router.post('/', validate({ body: createThingSchema }), controller.create)
 *
 * The parsed result is stored on req.validated, and controllers read only from
 * there. Zod strips unknown fields, so a client cannot smuggle in extra
 * properties such as `role: "ADMIN"` or `price: 1`.
 *
 * A failed parse throws a ZodError, which the central error handler turns
 * into a 400 response listing each invalid field.
 */
export function validate(schemas) {
  return (req, _res, next) => {
    req.validated = {};
    for (const part of ['params', 'query', 'body']) {
      if (schemas[part]) req.validated[part] = schemas[part].parse(req[part] ?? {});
    }
    next();
  };
}
