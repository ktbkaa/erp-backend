const { AsyncLocalStorage } = require('async_hooks');

const store = new AsyncLocalStorage();

function runWithRequest(ctx, fn) {
  return store.run(ctx, fn);
}

function currentRequest() {
  return store.getStore() || null;
}

module.exports = { runWithRequest, currentRequest };
