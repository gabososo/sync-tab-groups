/**
 * Returns a function running async tasks strictly one after another. Needed around
 * read-modify-write cycles on storage.local: overlapping runs (e.g. many groups removed
 * from the cloud at once) would each write back a stale copy and undo one another.
 */
export function createSerialQueue(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();

  return <T>(task: () => Promise<T>): Promise<T> => {
    const result = tail.then(task);
    tail = result.catch(() => undefined);
    return result;
  };
}
