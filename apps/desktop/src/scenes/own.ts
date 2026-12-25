/** The person's own picture for behind the first screen. It is made smaller and stays in this window's storage: it goes nowhere. */
const open = (): Promise<IDBDatabase> =>
  new Promise((ok, no) => {
    const r = indexedDB.open("jini-pictures", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("p");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
const run = async <T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const db = await open();
  try {
    return await new Promise<T>((ok, no) => {
      const r = f(db.transaction("p", mode).objectStore("p"));
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
  } finally {
    db.close();
  }
};
export const ownPicture = (): Promise<string | undefined> => run("readonly", (s) => s.get("home") as IDBRequest<string | undefined>);

export async function keepPicture(file: Blob): Promise<void> {
  const b = await createImageBitmap(file).catch(() => {
    throw new Error("That file is not a picture Jini can read");
  });
  const k = Math.min(1, 2560 / b.width, 1600 / b.height);
  const c = document.createElement("canvas");
  [c.width, c.height] = [Math.max(1, Math.round(b.width * k)), Math.max(1, Math.round(b.height * k))];
  c.getContext("2d")!.drawImage(b, 0, 0, c.width, c.height);
  b.close();
  await run("readwrite", (s) => s.put(c.toDataURL("image/jpeg", 0.88), "home"));
  window.dispatchEvent(new Event("own-picture"));
}
