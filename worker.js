// Python (Pyodide) running the real API code. One request at a time, like the one-worker server.
const PYODIDE = 'https://cdn.jsdelivr.net/pyodide/v314.0.8/full/';
let queue = start();

function idb(mode, action) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('soulmet-demo', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('state');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('state', mode);
      const request = action(tx.objectStore('state'));
      tx.oncomplete = () => { open.result.close(); resolve(request.result); };
      tx.onerror = tx.onabort = () => { open.result.close(); reject(tx.error); };
    };
  });
}

async function start() {
  const { loadPyodide } = await import(PYODIDE + 'pyodide.mjs');
  const [py, zip, saved] = await Promise.all([
    loadPyodide({ indexURL: PYODIDE, packages: ['fastapi', 'tzdata'] }),
    fetch('api.zip').then((r) => { if (!r.ok) throw Error('api.zip'); return r.arrayBuffer(); }),
    idb('readonly', (s) => s.get('data')),
  ]);
  py.unpackArchive(zip, 'zip', { extractDir: '/demo' });
  py.globals.set('saved', saved ?? null);
  await py.runPythonAsync(`
import sys, types
sys.path.insert(0, "/demo")

# A browser tab has no threads, so plain functions run directly.
import anyio.to_thread
async def _direct(func, *args, **_):
    return func(*args)
anyio.to_thread.run_sync = _direct

# Google login is not part of the demo.
for name in ("google", "google.auth", "google.auth.exceptions", "google.auth.transport",
             "google.auth.transport.requests", "google.oauth2"):
    sys.modules[name] = types.ModuleType(name)
sys.modules["google.auth.exceptions"].GoogleAuthError = type("GoogleAuthError", (Exception,), {})
sys.modules["google.auth.transport.requests"].Request = object
sys.modules["google.oauth2"].id_token = None

import bridge
demo = bridge.Demo(saved)
async def handle(method, url, headers, body):
    status, out, answer = await demo.handle(method, url, headers.to_py(), body.to_bytes())
    return status, out, answer
`);
  return py;
}

async function answer(py, { method, url, headers, body }) {
  const result = await py.globals.get('handle')(method, url, headers, body);
  const [status, out, bytes] = result.toJs({ dict_converter: Object.fromEntries });
  result.destroy();
  if (method !== 'GET' && status < 400) {
    const data = py.runPython('demo.dump()');
    await idb('readwrite', (s) => s.put(data, 'data'));
  }
  return { status, headers: out, body: bytes };
}

onmessage = ({ data }) => {
  queue = queue.then(async (py) => {
    try {
      postMessage({ id: data.id, ...(await answer(py, data)) });
    } catch (e) {
      postMessage({ id: data.id, error: String(e) });
    }
    return py;
  });
  queue.catch((e) => postMessage({ id: data.id, error: String(e) }));
};
