// Web Worker entry for external plugin sandboxes (QuickJS runs inside this worker).
import {createWorkerEndpoint} from './workerProtocol';

const scope = self as unknown as {
  postMessage(message: any): void;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
};

createWorkerEndpoint({
  postMessage: (message) => scope.postMessage(message),
  setOnMessage: (handler) => {
    scope.addEventListener('message', (event) => handler(event.data));
  }
});
