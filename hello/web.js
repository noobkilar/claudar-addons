export default function register(claudar) {
  const counts = new Map();
  claudar.on('entries', ({ sessionId }) => { counts.delete(sessionId); claudar.rerender(); });
  claudar.on('session', () => claudar.rerender());

  return {
    render() {
      const session = claudar.session();
      if (!session) return claudar.el('p', { class: 'muted' }, 'No session selected.');
      const line = claudar.el('p', {}, '…');
      const show = (count) => { line.textContent = `${count} prompt${count === 1 ? '' : 's'} in ${session.title}`; };
      if (counts.has(session.id)) show(counts.get(session.id));
      else {
        claudar.api.get(`/count?sessionId=${encodeURIComponent(session.id)}`).then((res) => {
          if (!res.ok) { line.textContent = 'No count: restart Claudar to load the server module.'; return; }
          counts.set(session.id, res.data.count);
          show(res.data.count);
        });
      }
      const again = claudar.ui?.button('Count again', { size: 'sm', onclick: () => { counts.delete(session.id); claudar.rerender(); } });
      return claudar.el('div', {}, line, again);
    },
  };
}
