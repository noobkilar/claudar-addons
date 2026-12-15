export default function register(claudar) {
  const counts = new Map();
  claudar.on('entries', ({ sessionId }) => { counts.delete(sessionId); claudar.rerender(); });
  claudar.on('session', () => claudar.rerender());

  return {
    render() {
      const session = claudar.session();
      if (!session) return claudar.el('p', { class: 'muted' }, 'No session selected.');
      const line = claudar.el('p', {}, '…');
      const list = claudar.el('ul', {});
      const show = ({ count, prompts = [] }) => {
        line.textContent = `${count} prompt${count === 1 ? '' : 's'} in ${session.title}`;
        const render = (text) => claudar.el('li', {}, text);
        list.replaceChildren(...claudar.ui?.pager?.(prompts, { key: `hello:${session.id}`, render }) ?? prompts.slice(0, 50).map(render));
      };
      if (counts.has(session.id)) show(counts.get(session.id));
      else {
        claudar.api.get(`/count?sessionId=${encodeURIComponent(session.id)}`).then((res) => {
          if (!res.ok) { line.textContent = 'No count: restart Claudar to load the server module.'; return; }
          counts.set(session.id, res.data);
          show(res.data);
        });
      }
      const again = claudar.ui?.button('Count again', { size: 'sm', onclick: () => { counts.delete(session.id); claudar.rerender(); } });
      const forward = claudar.show && claudar.ui?.button('Bring forward', { size: 'sm', onclick: () => claudar.show(session.id) });
      return claudar.el('div', {}, line, again, forward, list);
    },
  };
}
