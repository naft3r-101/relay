'use strict';

// Only the front request can be answered. Signals and callbacks never leave
// the main process, and a late click cannot answer the next request.
function createPrompts(changed) {
  const requests = [];
  let sequence = 0;

  function finish(request, accepted) {
    const index = requests.indexOf(request);
    if (index < 0) return;
    requests.splice(index, 1);
    request.signal?.removeEventListener('abort', request.abort);
    request.resolve(accepted);
    if (!index) changed();
  }

  return {
    get current() { return requests[0]?.content ?? null; },
    ask({ signal, ...content }) {
      if (signal?.aborted || requests.some(r => r.content.kind === content.kind)) return Promise.resolve(false);
      return new Promise(resolve => {
        const request = { content: { ...content, id: ++sequence }, resolve, signal };
        request.abort = () => finish(request, false);
        signal?.addEventListener('abort', request.abort, { once: true });
        requests.push(request);
        if (requests.length === 1) changed();
      });
    },
    answer(id, accepted) {
      const first = requests[0];
      if (!first || id !== first.content.id) return;
      // A picker resolves with one of the options it shows; anything else declines it.
      const { options } = first.content;
      if (!options) return finish(first, accepted === true);
      const chosen = options.some(option => option.id === accepted?.choice);
      finish(first, chosen ? { choice: accepted.choice, sound: accepted.sound === true } : false);
    },
    // New options for the picker on screen (its windows come and go).
    update(id, options) {
      const first = requests[0];
      if (!first?.content.options || first.content.id !== id) return false;
      first.content.options = options;
      return true;
    },
    cancelAll() {
      // Drain the queue backwards to avoid briefly exposing the next prompt.
      while (requests.length) finish(requests.at(-1), false);
    }
  };
}

module.exports = { createPrompts };
