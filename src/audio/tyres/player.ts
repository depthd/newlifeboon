import processorUrl from './trial-worklet.js?worker&url';
import type { VehicleSoundFrame } from './frame.ts';

/** One worklet renders both stems. An injected context and destination remain caller-owned. */
export function createTrialVehicleAudio(shared?: AudioContext, destination?: AudioNode) {
  let context = shared,
    node: AudioWorkletNode | undefined,
    setup: Promise<void> | undefined;
  let active = false,
    disposed = false,
    epoch = 0;
  let frame: VehicleSoundFrame | undefined;
  const silent = { wheels: [], engine: { rpm: 0, running: false } };
  function publish() {
    node?.port.postMessage(active && !document.hidden && frame ? frame : silent);
  }
  function visibilityChanged() {
    // A model or scene can change while animation frames are suspended.
    if (document.hidden) frame = undefined;
    publish();
  }
  document.addEventListener('visibilitychange', visibilityChanged);
  function stop() {
    ++epoch;
    active = false;
    frame = undefined;
    publish();
    const turn = epoch;
    if (!shared && context?.state === 'running')
      setTimeout(() => {
        if (!active && turn === epoch && !disposed) void context?.suspend().catch(() => {});
      }, 180);
  }
  return {
    async activate() {
      if (disposed) throw Error('Disposed vehicle audio');
      if (!context) context = new AudioContext();
      const session = context,
        turn = ++epoch;
      active = true;
      const resumed = session.resume();
      if (!setup)
        setup = session.audioWorklet
          .addModule(processorUrl)
          .then(() => {
            if (disposed) return;
            node = new AudioWorkletNode(session, 'trial-vehicle-sound', {
              numberOfInputs: 0,
              outputChannelCount: [1],
            });
            node.connect(destination ?? session.destination);
            node.onprocessorerror = () => {
              node?.disconnect();
              node = undefined;
              setup = undefined;
              stop();
            };
          })
          .catch((e: unknown) => {
            setup = undefined;
            throw e;
          });
      try {
        await Promise.all([resumed, setup]);
        publish();
        if (!active && !shared && !disposed) await session.suspend();
      } catch (e) {
        if (epoch === turn) stop();
        throw e;
      }
    },
    setState(next: VehicleSoundFrame) {
      if (active && !document.hidden) {
        frame = next;
        publish();
      }
    },
    stop,
    dispose() {
      stop();
      disposed = true;
      document.removeEventListener('visibilitychange', visibilityChanged);
      node?.port.postMessage(null);
      node?.port.close();
      node?.disconnect();
      if (!shared && context) void context.close().catch(() => {});
    },
  };
}
