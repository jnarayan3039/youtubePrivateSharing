// Runs async tasks strictly one after another; a rejection does not poison the chain.
export function createSerial() {
  let tail = Promise.resolve();
  return fn => {
    const run = tail.then(fn);
    tail = run.catch(() => {});
    return run;
  };
}
