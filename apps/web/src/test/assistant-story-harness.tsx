import { useLayoutEffect, useState, type ReactNode } from 'react';

/**
 * Story mount drivers for the AI Support UI layer (docs/testing-guide.md §6).
 *
 * A state that only exists after an owner action or after streamed events arrive (a streaming
 * reply, a held Apply, the re-read after a `CONFLICT`, a failed enqueue) must be on screen when the
 * visual layer captures the story, before any `play` function runs. A mount driver runs that
 * interaction in a layout effect, so the story reaches the state it is named after and `play` only
 * asserts it.
 */

/** One story's per-mount server: created by its render, read back by its driver and its `play`. */
export interface StoryMount<T> {
  /** Builds the mount's server and remembers it, so `server()` answers for the mount on screen. */
  mount: () => T;
  /** Wraps one driver, which `Mounted` runs once for the mount that rendered the story. */
  drive: (run: (server: T) => Promise<void>) => (server: T) => void;
  /** The server of the mount that rendered this story. */
  server: () => T;
  /** Resolves after the mount driver finished bringing the story to its state. */
  settled: () => Promise<void>;
}

export function storyMount<T>(make: () => T): StoryMount<T> {
  const holder: { current: T | null; done: Promise<void> } = {
    current: null,
    done: Promise.resolve(),
  };
  return {
    mount() {
      holder.current = make();
      return holder.current;
    },
    drive(run) {
      return (server: T) => {
        const done = run(server);
        // `play` awaits the same promise through `settled()`; this catch only keeps a rejected
        // driver from surfacing as an unhandled rejection before `play` reads it.
        done.catch(() => {});
        holder.done = done;
      };
    },
    server() {
      if (holder.current === null) {
        throw new Error('The story mount was not rendered.');
      }
      return holder.current;
    },
    settled() {
      return holder.done;
    },
  };
}

/**
 * Mounts the story through one driver of its own server: the driver runs before the first paint, so
 * the captured frame is the state the story is named after. The server is created once per mount by
 * the story's own factory, so a re-render never shares another story's state.
 */
export function Mounted<T>({
  mount,
  drive,
  children,
}: {
  mount: () => T;
  drive: (server: T) => void;
  children: (server: T) => ReactNode;
}) {
  const [server] = useState(mount);
  useLayoutEffect(() => {
    drive(server);
    // The driver runs once for this mount; it is what brings the story to its state.
  }, []);
  return <>{children(server)}</>;
}

/** The same driver, for a story whose state needs no server (local component state only). */
export function Driven({ drive, children }: { drive: () => void; children: ReactNode }) {
  useLayoutEffect(() => {
    drive();
    // The driver runs once for this mount; it is what brings the story to its state.
  }, []);
  return <>{children}</>;
}
