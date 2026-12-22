// Just enough of a page for a module's own logic: nodes, their text, their clicks.
const nodesIn = (node) => [node, ...node.children.filter((c) => typeof c === 'object').flatMap(nodesIn)];

export function el(tag, attrs = {}, ...children) {
  const node = {
    tag, ...attrs, dataset: {}, scrollTop: 0, children: [],
    append(...added) { this.children.push(...added.filter((c) => c != null && c !== '')); },
    replaceChildren(...added) { this.children = []; this.append(...added); },
    replaceWith() {},
    addEventListener(event, fn) { this[`on${event}`] = fn; },
    setAttribute(name, value) { this[name] = value; },
    contains: () => false,
    matchesClass(selector) { return String(this.class ?? '').split(' ').includes(selector.slice(1)); },
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; },
    querySelectorAll(selector) { return nodesIn(this).slice(1).filter((n) => (selector.startsWith('.') ? n.matchesClass(selector) : n.tag === selector)); },
    get textContent() { return this.children.map((c) => (typeof c === 'object' ? c.textContent : String(c))).join(''); },
    set textContent(text) { this.children = [String(text)]; },
  };
  if (attrs['data-key']) node.dataset.key = attrs['data-key'];
  node.append(...children.flat());
  return node;
}

export const buttonsOf = (node, label) => nodesIn(node).filter((n) => n.tag === 'button' && n.textContent === label);
export const flush = () => new Promise((resolve) => setImmediate(resolve));

export function fakeClaudar({ get = () => ({ ok: true, data: {} }), post = () => ({ ok: true, data: {} }), ...extra } = {}) {
  const posts = [], toasts = [], listeners = {};
  const button = (label, { tone, size, ...attrs } = {}) => el('button', attrs, label);
  const pager = (items, { render }) => items.map(render);
  pager.reveal = () => {};
  const claudar = {
    el,
    api: { get: async (path) => get(path), post: async (path, body) => { posts.push([path, body]); return post(path, body); } },
    ui: { button, pager, empty: (content, { action } = {}) => el('p', {}, content, action), segmented: () => el('div'), chip: (content) => el('span', {}, content), switch: () => el('button') },
    on: (event, fn) => { listeners[event] = fn; },
    toast: (text) => toasts.push(text),
    session: () => null,
    viewId: () => null,
    setBadge: () => {},
    rerender: () => {},
    show: () => {},
    skeleton: () => el('div'),
    relativeTime: () => 'now',
    jsonTree: () => el('div'),
    locale: () => 'fr',
    ...extra,
  };
  return { claudar, posts, toasts, emit: (event, data) => listeners[event](data) };
}
