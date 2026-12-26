// The part of the page that talks to the worker.
import code from "./worker-code.js";

// Each step has the same time as a file has in the command line.
const SECONDS = 30;

export class Stopped extends Error {}

let worker;
let current;
let lastId = 0;

// The worker starts from an address that this page makes, because then the browser gives it the same rules as the page:
// with its own address, the ones of index.html that block connections would not count for it. All its code is here, so
// that a new worker needs no connection.
const address = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
const policy = globalThis.trustedTypes?.createPolicy("unbinary", { createScriptURL: (url) => url });

export function start() {
  if (worker) return;
  worker = new Worker(policy ? policy.createScriptURL(address) : address, { type: "module" });
  let isReady = false;
  worker.onmessage = ({ data: { id, progress, result, error, ready } }) => {
    isReady ||= Boolean(ready);
    if (!current || id !== current.id) return;
    if (progress) {
      current.restart();
      current.tell?.(progress);
    } else if (error === undefined) finish().resolve(result);
    else end("memory");
  };
  worker.onerror = (event) => {
    event.preventDefault();
    end(isReady ? "memory" : "load");
  };
}

// Asks the worker for something. Rejects with Stopped if it takes too long, or if stop is called.
export function ask(action, values = {}, tell) {
  if (current) end("replaced");
  start();
  return new Promise((resolve, reject) => {
    lastId++;
    const id = lastId;
    const restart = () => {
      clearTimeout(current.timer);
      current.timer = setTimeout(() => stop("time"), SECONDS * 1000);
    };
    current = { id, resolve, reject, tell, restart };
    restart();
    worker.postMessage({ id, action, ...values });
  });
}

// Ends what the worker does now, in the middle of whatever it is. The next one is ready before anyone needs it.
export function stop(reason) {
  if (!current) return;
  end(reason);
  start();
}

function end(reason) {
  worker?.terminate();
  worker = undefined;
  if (current) finish().reject(new Stopped(reason));
}

function finish() {
  const done = current;
  clearTimeout(done.timer);
  current = undefined;
  return done;
}
