import request from 'supertest';
import { createApp } from '../../src/app';

const app = createApp();

describe('Swagger docs', () => {
  it('serves the OpenAPI spec as JSON', async () => {
    const res = await request(app).get('/api-docs.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toMatch(/^3\./);
  });

  it('documents the auth and health routes', async () => {
    const { body } = await request(app).get('/api-docs.json');
    expect(body.paths).toHaveProperty('/health');
    expect(body.paths['/auth/register']).toHaveProperty('post');
    expect(body.paths['/auth/login']).toHaveProperty('post');
  });

  it('defines the shared Error/User schemas and the bearer security scheme', async () => {
    const { body } = await request(app).get('/api-docs.json');
    expect(body.components.schemas).toHaveProperty('Error');
    expect(body.components.schemas).toHaveProperty('User');
    expect(body.components.securitySchemes.bearerAuth).toMatchObject({ type: 'http', scheme: 'bearer' });
  });

  // method + path -> [needs a token, documented status codes]. Mirrors the table in docs/SPEC.md.
  it.each([
    ['get /health', false, ['200']],
    ['post /auth/register', false, ['201', '400', '409']],
    ['post /auth/login', false, ['200', '400', '401']],
    ['get /movies', false, ['200', '400']],
    ['post /movies', true, ['201', '400', '401']],
    ['get /movies/{id}', false, ['200', '400', '404']],
    ['put /movies/{id}', true, ['200', '400', '401', '403', '404']],
    ['delete /movies/{id}', true, ['204', '400', '401', '403', '404']],
    ['get /movies/{movieId}/reviews', false, ['200', '400', '404']],
    ['post /movies/{movieId}/reviews', true, ['201', '400', '401', '404', '409']],
    ['get /reviews/{id}', false, ['200', '400', '404']],
    ['put /reviews/{id}', true, ['200', '400', '401', '403', '404']],
    ['delete /reviews/{id}', true, ['204', '400', '401', '403', '404']],
  ])('documents %s with its auth requirement and status codes', async (route, needsToken, codes) => {
    const { body } = await request(app).get('/api-docs.json');
    const [method, path] = route.split(' ') as [string, string];
    const operation = body.paths[path]?.[method];

    expect(operation).toBeDefined();
    expect(Object.keys(operation.responses).sort()).toEqual(codes);
    expect(operation.security).toEqual(needsToken ? [{ bearerAuth: [] }] : undefined);
    expect(operation.tags).toHaveLength(1);
  });

  it('has no $ref pointing at a missing component', async () => {
    const { body } = await request(app).get('/api-docs.json');
    const refs = [...JSON.stringify(body).matchAll(/"\$ref":"#\/components\/(\w+)\/(\w+)"/g)];

    expect(refs.length).toBeGreaterThan(0);
    for (const [, section, name] of refs) {
      expect(body.components[section as string]).toHaveProperty(name as string);
    }
  });

  it('serves the Swagger UI page at /api-docs', async () => {
    const res = await request(app).get('/api-docs/');
    expect(res.status).toBe(200);
    expect(res.text).toContain('swagger-ui');
  });
});
