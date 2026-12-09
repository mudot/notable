import { afterEach, describe, expect, it, vi } from "vitest";
import { createRemoteBrowserTextBatcher } from "./remoteBrowserTextBatch";

describe("remote browser text batching", () => {
  afterEach(() => vi.useRealTimers());

  it("sends consecutive characters together after a short quiet period", () => {
    vi.useFakeTimers();
    const send = vi.fn();
    const batcher = createRemoteBrowserTextBatcher(send, 40);

    batcher.append("Ric");
    batcher.append("ardo");
    expect(send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(39);
    expect(send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith("Ricardo");
  });

  it("flushes pending text immediately before a following key action", () => {
    vi.useFakeTimers();
    const send = vi.fn();
    const batcher = createRemoteBrowserTextBatcher(send, 40);

    batcher.append("user");
    batcher.flush();
    batcher.flush();
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith("user");
  });

  it("splits long input into chunks that stay within the batch limit", () => {
    vi.useFakeTimers();
    const send = vi.fn();
    const batcher = createRemoteBrowserTextBatcher(send, 40, 256);

    batcher.append("a".repeat(300));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toHaveLength(256);
    vi.advanceTimersByTime(40);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0]).toHaveLength(44);
  });
});
