const request = require('supertest');
const { createApp } = require('../app');
const openapiSpec = require('../openapi');

function extractMountPrefix(regexp) {
  if (!regexp || regexp.fast_slash) {
    return '';
  }
  const source = regexp.source
    .replace(/^\^/, '')
    .replace(/\\\/\?\(\?=\\\/\|\$\)$/, '')
    .replace(/\(\?=\\\/\|\$\)$/, '')
    .replace(/\\\//g, '/');
  return source === '/' ? '' : source;
}

function normalizeOpenApiPath(expressPath) {
  const cleaned = expressPath.replace(/\/+/g, '/').replace(/\/$/, '') || '/';
  return cleaned.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}

function collectMountedRoutes(stack, prefix = '', routes = new Set()) {
  for (const layer of stack) {
    if (layer.route) {
      const routePath = layer.route.path;
      if (routePath === '*') {
        continue;
      }
      const fullPath = normalizeOpenApiPath(`${prefix}${routePath}`);
      for (const [method, enabled] of Object.entries(layer.route.methods)) {
        if (enabled && method !== '_all') {
          routes.add(`${method.toUpperCase()} ${fullPath}`);
        }
      }
    } else if (layer.name === 'router' && layer.handle && Array.isArray(layer.handle.stack)) {
      const mountPrefix = extractMountPrefix(layer.regexp);
      if (mountPrefix === '/api-docs') {
        continue;
      }
      collectMountedRoutes(layer.handle.stack, `${prefix}${mountPrefix}`, routes);
    }
  }
  return routes;
}

function collectSpecRoutes(spec) {
  const httpMethods = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
  const routes = new Set();
  for (const [pathKey, pathItem] of Object.entries(spec.paths || {})) {
    for (const method of Object.keys(pathItem)) {
      if (httpMethods.has(method.toLowerCase())) {
        routes.add(`${method.toUpperCase()} ${pathKey}`);
      }
    }
  }
  return routes;
}

describe('OpenAPI specification and Swagger UI', () => {
  const app = createApp();

  test('GET /api-docs/ serves Swagger UI HTML', async () => {
    const res = await request(app).get('/api-docs/');
    expect([200, 301]).toContain(res.status);
    if (res.status === 200) {
      expect(res.text).toContain('swagger-ui');
    }
  });

  test('GET /api-docs redirects or serves Swagger UI', async () => {
    const res = await request(app).get('/api-docs');
    expect([200, 301]).toContain(res.status);
  });

  test('spec declares OpenAPI 3.0.3 and x-user-email apiKey security scheme', () => {
    expect(openapiSpec.openapi).toBe('3.0.3');
    expect(openapiSpec.components.securitySchemes.UserEmailAuth).toMatchObject({
      type: 'apiKey',
      in: 'header',
      name: 'x-user-email'
    });
    expect(openapiSpec.security).toEqual([{ UserEmailAuth: [] }]);
    expect(openapiSpec.paths['/api/auth/login'].post.security).toEqual([]);
    expect(openapiSpec.paths['/health'].get.security).toEqual([]);
    expect(openapiSpec.components.schemas.WorkEntryInput.properties.hours.exclusiveMinimum).toBe(true);
    expect(openapiSpec.components.schemas.UpdateWorkEntryInput.properties.hours.exclusiveMinimum).toBe(true);
    expect(openapiSpec.components.schemas.WorkEntry.properties.category.enum).toContain(null);
  });

  test('every mounted Express route exists in the OpenAPI spec and vice versa', () => {
    const mountedRoutes = collectMountedRoutes(app._router.stack);
    const specRoutes = collectSpecRoutes(openapiSpec);

    const missingFromSpec = [...mountedRoutes].filter((r) => !specRoutes.has(r)).sort();
    const missingFromApp = [...specRoutes].filter((r) => !mountedRoutes.has(r)).sort();

    expect(missingFromSpec).toEqual([]);
    expect(missingFromApp).toEqual([]);
    expect(mountedRoutes.size).toBeGreaterThan(0);
  });
});
