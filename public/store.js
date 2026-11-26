// Projects and versions, saved in the browser's IndexedDB.
const DB_NAME = "diagram-studio";
const STORE = "projects";

let dbPromise;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const s = req.result.createObjectStore(STORE, { keyPath: "id" });
      s.createIndex("updatedAt", "updatedAt");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const request = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(request.result);
    t.onerror = () => reject(t.error);
  });
}

export const newId = () => crypto.randomUUID();

export function newProject() {
  const now = Date.now();
  return { id: newId(), title: "Untitled diagram", createdAt: now, updatedAt: now, messages: [] };
}

export async function listProjects() {
  const all = await tx("readonly", (s) => s.getAll());
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export const getProject = (id) => tx("readonly", (s) => s.get(id));

export function saveProject(p) {
  p.updatedAt = Date.now();
  return tx("readwrite", (s) => s.put(structuredClone(p)));
}

export const deleteProject = (id) => tx("readwrite", (s) => s.delete(id));
