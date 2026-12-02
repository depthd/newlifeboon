import workletUrl from './worklet.js?worker&url';

/** Signed load is net engine torque divided by available positive torque at this RPM.
 * If unavailable the voice can approximate it using throttle (0..1). */
export interface Niva17State {
  rpm: number;
  throttle: number;
  load?: number;
  gear: number; // -1 reverse, 0 neutral, 1..5 forward
  fuelCut?: boolean;
  running?: boolean;
}

export function createNiva17Player() {
  let context: AudioContext | undefined;
  let node: AudioWorkletNode | undefined;
  let ready: Promise<void> | undefined;
  let current: Niva17State = { rpm: 0, throttle: 0, gear: 0, running: false };
  function update() {
    node?.port.postMessage(document.hidden ? { ...current, running: false } : current);
  }
  document.addEventListener('visibilitychange', update);
  return {
    /** Call within a click/key event. An unsuccessful activation can be retried. */
    async activate() {
      if (!context) context = new AudioContext();
      const session = context;
      const resumed = session.resume();
      if (!ready) {
        ready = session.audioWorklet
          .addModule(workletUrl)
          .then(() => {
            node = new AudioWorkletNode(session, 'niva-legend-17', {
              numberOfInputs: 0,
              outputChannelCount: [1],
              processorOptions: { state: { ...current, running: false } },
            });
            node.connect(session.destination);
            update();
          })
          .catch((error: unknown) => {
            ready = undefined;
            throw error;
          });
      }
      await Promise.all([resumed, ready]);
    },
    setState(state: Niva17State) {
      current = state;
      update();
    },
    dispose() {
      document.removeEventListener('visibilitychange', update);
      node?.disconnect();
      if (context) void context.close();
    },
  };
}
