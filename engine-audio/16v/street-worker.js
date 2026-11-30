import { renderStreet, wav } from './street.js?hybrid=1';
import { decodeRecording, recordingUrl } from './recorded-engine.js';

self.onmessage = async ({ data }) => {
  try {
    const model = wav(renderStreet(data));
    const response = await fetch(recordingUrl);
    if (!response.ok) throw new Error('Не загрузилась запись двигателя.');
    const recording = decodeRecording(await response.arrayBuffer());
    const hybrid = wav(renderStreet(data, recording));
    // Cached versions of the model-only player still read the bytes field.
    self.postMessage({ model, hybrid, bytes: model }, [model, hybrid]);
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
