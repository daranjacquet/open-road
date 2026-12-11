/// <reference lib="webworker" />
import type { Relief } from './blendermap';
import { buildWorldData, transferList } from './worlddata';

const scope = self as unknown as DedicatedWorkerGlobalScope;
// The page sends the relief drawn in Blender (null if the map has none: the generated one), then
// the world is built over it.
scope.onmessage = (e: MessageEvent<Relief | null>) => {
  try {
    const data = buildWorldData(e.data ?? undefined);
    scope.postMessage(data, transferList(data));
  } catch (err) {
    scope.postMessage({ error: String(err) });
  }
};
