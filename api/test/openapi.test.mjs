import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createOpenApi, sheetText } from '../openapi.mjs';

const file = fileURLToPath(new URL('./fixtures/openapi-mini.json', import.meta.url));
const api = { name: 'api', base: 'http://localhost:8083/api', openapi: file };

test('find by words', async () => {
  const o = createOpenApi();
  const found = await o.find(api, 'employee create');
  assert.deepEqual(found.map((f) => `${f.method} ${f.path}`), ['POST /api/v3/employees']);
  assert.equal((await o.find(api, 'employees')).length, 3);
});

test('sheet resolves refs', async () => {
  const sheet = await createOpenApi().sheet(api, 'POST', '/api/v3/employees');
  assert.equal(sheet.summary, 'Create an employee');
  const schema = sheet.requestBody.content['application/json'].schema;
  assert.equal(schema.properties.name.type, 'string');
  assert.equal(typeof schema.properties.manager, 'object');
  assert.deepEqual(Object.keys(sheet.responses), ['201', '422']);
  assert.match(sheetText(sheet), /Create an employee/);
});

test('concrete path matches template', async () => {
  const o = createOpenApi();
  assert.equal((await o.sheet(api, 'GET', '/v3/employees/12')).summary, 'Show one employee');
  assert.equal((await o.sheet(api, 'get', 'http://localhost:8083/api/v3/employees/12?x=1')).path, '/api/v3/employees/{id}');
  assert.equal(await o.sheet(api, 'DELETE', '/v3/employees/12'), null);
});

test('missing doc gives the generate hint', async () => {
  const fetchImpl = async () => new Response('nope', { status: 404 });
  const o = createOpenApi({ fetchImpl });
  const r = await o.load({ name: 'x', openapi: 'http://localhost:1/doc.json', generate: 'php artisan l5-swagger:generate' });
  assert.deepEqual(r, { missing: true, hint: 'php artisan l5-swagger:generate' });
  assert.deepEqual(await o.find({ name: 'y', openapi: null }, 'a'), []);
});
