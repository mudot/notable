export interface RemoteBrowserTextBatcher {
  append: (text: string) => void;
  flush: () => void;
}

export function createRemoteBrowserTextBatcher(
  send: (text: string) => void,
  delayMs = 40,
  maxBatchLength = 256,
): RemoteBrowserTextBatcher {
  let pending = "";
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (!pending) return;
    const text = pending;
    pending = "";
    send(text);
  };

  return {
    append(text) {
      if (!text) return;
      pending += text;
      while (pending.length >= maxBatchLength) {
        const batch = pending.slice(0, maxBatchLength);
        pending = pending.slice(maxBatchLength);
        send(batch);
      }
      if (!pending) return;
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(flush, delayMs);
    },
    flush,
  };
}
