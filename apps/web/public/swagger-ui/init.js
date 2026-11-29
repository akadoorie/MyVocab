/* global document, window */
// Starts Swagger UI on /api/admin/docs. A served file, not inline code: the page's CSP allows only
// scripts from this site. The page says which "Try it out" methods are allowed (GET only in
// production).
(function () {
  var root = document.getElementById('swagger-ui');
  if (!root || !window.SwaggerUIBundle) return;
  window.SwaggerUIBundle({
    url: root.getAttribute('data-spec-url'),
    dom_id: '#swagger-ui',
    supportedSubmitMethods: (root.getAttribute('data-methods') || 'get').split(','),
    deepLinking: false,
    // No online validator badge: it would call an outside service.
    validatorUrl: null,
  });
})();
