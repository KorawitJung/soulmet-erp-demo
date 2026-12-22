// Sends the app's API calls to the Python worker instead of a server.
(() => {
  const worker = new Worker('worker.js', { type: 'module' });
  const waiting = new Map();
  const realFetch = window.fetch.bind(window);
  let next = 0;

  worker.onmessage = ({ data }) => {
    const { resolve, reject } = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error) {
      console.error('demo:', data.error);
      reject(new TypeError(data.error));
    } else {
      resolve(new Response(data.body, { status: data.status, headers: data.headers }));
    }
  };

  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, document.baseURI);
    if (url.hostname !== 'demo.invalid') return realFetch(input, init);
    const request = new Request(input, init);
    const message = {
      id: next++,
      method: request.method,
      url: url.pathname + url.search,
      headers: Object.fromEntries(request.headers),
      body: new Uint8Array(await request.arrayBuffer()),
    };
    return new Promise((resolve, reject) => {
      waiting.set(message.id, { resolve, reject });
      worker.postMessage(message);
    });
  };

  document.getElementById('demo-reset').onclick = () => {
    if (!confirm('ล้างข้อมูลทดลองในเครื่องนี้ทั้งหมด?')) return;
    worker.terminate();
    const gone = indexedDB.deleteDatabase('soulmet-demo');
    gone.onsuccess = gone.onerror = () => { location.hash = ''; location.reload(); };
  };
})();
