import { useEffect, useRef } from 'react';

/** Bridge calls in the road worker. An answer to an older question, after the choices changed, is dropped: call `forget`. */
export function useRoadWorker() {
  const worker = useRef<Worker>();
  const waiting = useRef(new Map<number, (reply: string) => void>());
  const asked = useRef(0);
  useEffect(() => {
    const w = new Worker(new URL('../worker/road.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<{ id: number; reply: string }>) => waiting.current.get(e.data.id)?.(e.data.reply);
    worker.current = w;
    return () => w.terminate();
  }, []);
  const call = <T,>(method: string, args: unknown): Promise<T> =>
    new Promise((resolve, reject) => {
      const id = ++asked.current;
      waiting.current.set(id, (reply) => {
        waiting.current.delete(id);
        if (id !== asked.current) return;
        const r = JSON.parse(reply) as { ok: true; result: T } | { ok: false; error: { message: string } };
        if (r.ok) resolve(r.result);
        else reject(new Error(r.error.message));
      });
      worker.current!.postMessage({ id, method, args });
    });
  return { call, forget: () => { asked.current++; } };
}
