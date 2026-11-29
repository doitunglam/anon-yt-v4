export interface WordCountOutput {
  words: number;
  characters: number;
}

export interface ToolPort {
  wordCount(text: string): Promise<WordCountOutput>;
}

export interface DomainAgentObserver {
  onStep?(info: { node: string; detail?: string }): Promise<void> | void;
  onToolCall?(info: {
    callId: string;
    toolName: string;
    argsSummary?: string;
  }): Promise<void> | void;
  onToolResult?(info: {
    callId: string;
    toolName: string;
    ok: boolean;
    outputSummary?: string;
  }): Promise<void> | void;
  onMessageDelta?(info: { delta: string }): Promise<void> | void;
}

export interface ApprovalRequest {
  interruptId: string;
  prompt: string;
  summary: string;
  wordCount: number;
  graphVersion: string;
}

export interface ApprovalDecision {
  approved: boolean;
  note?: string;
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const reason =
      signal.reason instanceof Error
        ? signal.reason
        : new DOMException(
            typeof signal.reason === 'string'
              ? signal.reason
              : 'Run cancelled',
            'AbortError',
          );
    throw reason;
  }
}

export async function delayWithSignal(
  ms: number,
  signal?: AbortSignal,
): Promise<void> {
  throwIfAborted(signal);
  if (ms <= 0) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      const reason =
        signal?.reason instanceof Error
          ? signal.reason
          : new DOMException(
              typeof signal?.reason === 'string'
                ? signal.reason
                : 'Run cancelled',
              'AbortError',
            );
      reject(reason);
    };

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
