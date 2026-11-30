import { renderStreet, wav } from './street.js';
self.onmessage = ({ data }) => {
  try {
    const bytes = wav(renderStreet(data));
    self.postMessage({ bytes }, [bytes]);
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
