/** Waits for work that can be dropped, but no longer than the signal allows. Rejects with the signal's reason. */
export function unlessAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, (err) => reject(signal.aborted ? signal.reason : err)).finally(() => signal.removeEventListener("abort", stop));
  });
}
