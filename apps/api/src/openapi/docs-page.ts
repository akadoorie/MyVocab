/** "Try it out" sends only GET requests in production; every method locally. */
export function tryItOutMethods(isProduction: boolean): string {
  return isProduction ? 'get' : 'get,post,put,patch,delete';
}

/** The Swagger page: files only, no inline code (DOCS_CSP in middleware/api-headers.ts). */
export function docsPage(isProduction: boolean): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>FlipGloss API</title>
    <link rel="stylesheet" href="/swagger-ui/swagger-ui.css" />
  </head>
  <body>
    <div id="swagger-ui" data-spec-url="/api/admin/openapi.json" data-methods="${tryItOutMethods(isProduction)}"></div>
    <script src="/swagger-ui/swagger-ui-bundle.js"></script>
    <script src="/swagger-ui/init.js"></script>
  </body>
</html>
`;
}
