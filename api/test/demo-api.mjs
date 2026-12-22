// A made-up shop API to try claudar-api and the API addon by hand: `node test/demo-api.mjs [port]`.
// Its identities are fake: admin/admin-pass may write, client/client-pass may only read.
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

const USERS = { admin: 'admin-pass', client: 'client-pass' };
const ORDER = { type: 'object', required: ['item'], properties: { id: { type: 'integer' }, item: { type: 'string' }, quantity: { type: 'integer' } } };
const ID = [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }];
const reply = (description) => ({ description });

export const DEMO_DOC = {
  openapi: '3.0.0',
  info: { title: 'Demo shop', version: '1.0.0' },
  paths: {
    '/login': { post: { summary: 'Get a token', responses: { 200: reply('the token'), 401: reply('wrong user or password') } } },
    '/orders': {
      get: { summary: 'List the orders', responses: { 200: reply('the orders') } },
      post: { summary: 'Create an order', requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } } }, responses: { 201: reply('created'), 403: reply('not an admin'), 422: reply('no item') } },
    },
    '/orders/{id}': {
      parameters: ID,
      get: { summary: 'Read one order', responses: { 200: reply('the order'), 404: reply('unknown order') } },
      delete: { summary: 'Delete an order', responses: { 204: reply('deleted'), 403: reply('not an admin'), 404: reply('unknown order') } },
    },
    '/boom': { get: { summary: 'Always fails', responses: { 500: reply('a server error') } } },
  },
  components: { schemas: { Order: ORDER } },
};

export function createDemoApi() {
  const orders = new Map([[1, { id: 1, item: 'book', quantity: 2 }], [2, { id: 2, item: 'lamp', quantity: 1 }]]);
  let nextId = 3;
  return createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const path = req.url.split('?')[0];
      const answer = (status, json) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(json === undefined ? '' : JSON.stringify(json)); };
      const body = (() => { try { return JSON.parse(raw); } catch { return {}; } })() ?? {};
      if (path === '/openapi.json') return answer(200, DEMO_DOC);
      if (path === '/login' && req.method === 'POST') {
        return Object.hasOwn(USERS, body.user) && USERS[body.user] === body.password ? answer(200, { token: `demo-${body.user}` }) : answer(401, { error: 'wrong user or password' });
      }
      if (path === '/boom') return answer(500, { error: 'boom' });
      const user = Object.keys(USERS).find((u) => req.headers.authorization === `Bearer demo-${u}`);
      const id = /^\/orders\/(\d+)$/.exec(path)?.[1];
      if (path === '/orders' && req.method === 'GET') return answer(200, { data: [...orders.values()] });
      if (id && req.method === 'GET') return orders.has(Number(id)) ? answer(200, orders.get(Number(id))) : answer(404, { error: 'unknown order' });
      const isWrite = (path === '/orders' && req.method === 'POST') || (id && req.method === 'DELETE');
      if (!isWrite) return answer(404, { error: 'no route' });
      if (user !== 'admin') return answer(403, { error: 'not an admin' });
      if (req.method === 'DELETE') return orders.delete(Number(id)) ? answer(204) : answer(404, { error: 'unknown order' });
      if (!body.item) return answer(422, { error: 'item is required' });
      const order = { id: nextId++, item: body.item, quantity: body.quantity ?? 1 };
      orders.set(order.id, order);
      return answer(201, order);
    });
  });
}

// What the profile declares under `apis.list.demo` to get identities and the documentation.
export const demoApiProfile = (base) => ({
  base,
  openapi: `${base}/openapi.json`,
  identities: {
    kind: 'login',
    credentials: `echo '{"admin":{"user":"admin","password":"admin-pass"},"client":{"user":"client","password":"client-pass"}}'`,
    login: { url: '/login', body: { user: '{user}', password: '{password}' }, token: 'token' },
  },
});

// `node --test` also runs this file: it must not stay listening there.
if (process.argv[1] === fileURLToPath(import.meta.url) && !process.env.NODE_TEST_CONTEXT) {
  const server = createDemoApi().listen(Number(process.argv[2] ?? 4790), '127.0.0.1', () => {
    process.stdout.write(`demo API on http://127.0.0.1:${server.address().port}\n`);
  });
}
