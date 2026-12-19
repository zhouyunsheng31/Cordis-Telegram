/*
 * SDK bootstrap evaluated inside the QuickJS context before plugin code.
 *
 * The only host function is `__twebHostCall(method, paramsJson) -> Promise<string>`.
 * Bootstrap captures it in a closure and deletes the global so plugin code
 * cannot call the raw bridge; plugin code still cannot bypass the broker even
 * if a reference leaked because every method/permission is re-checked on the
 * host. Plugin handlers are kept inside the sandbox; the host invokes them via
 * the non-writable `__twebDispatch(method, paramsJson)` entry, which always
 * resolves to a JSON envelope (so rejected promises never leak in QuickJS).
 */

export const EXTERNAL_SDK_BOOTSTRAP_SOURCE = String.raw`
(function() {
  'use strict';
  var __hostCallRaw = globalThis.__twebHostCall;
  try { delete globalThis.__twebHostCall; } catch (e) {}
  if (typeof __hostCallRaw !== 'function') throw new Error('tweb host bridge missing');
  var __meta = globalThis.__twebMeta || {id: '', version: '', apiVersion: ''};
  try { delete globalThis.__twebMeta; } catch (e) {}

  var __handlers = {
    commands: Object.create(null),
    renderers: Object.create(null),
    events: Object.create(null)
  };

  function makeError(code, message) {
    var err = new Error(message);
    err.code = code;
    return err;
  }

  function errorInfo(err) {
    if (err && typeof err === 'object') {
      return {
        code: err.code ? String(err.code) : 'E_PLUGIN_ERROR',
        name: String(err.name || 'Error'),
        message: String(err.message || err)
      };
    }
    return {code: 'E_PLUGIN_ERROR', name: 'Error', message: String(err)};
  }

  function hostCall(method, params) {
    var paramsJson;
    try {
      paramsJson = JSON.stringify(params === undefined ? null : params);
    } catch (e) {
      return Promise.reject(makeError('E_INVALID_PARAM', 'params are not JSON-serializable'));
    }
    if (typeof paramsJson !== 'string') paramsJson = 'null';
    return __hostCallRaw(String(method), paramsJson).then(function(raw) {
      var env;
      try { env = JSON.parse(raw); } catch (e) { throw makeError('E_HOST_CALL', 'invalid host response'); }
      if (!env || env.ok !== true) {
        var info = (env && env.error) || {};
        var err = new Error(String(info.message || 'host call failed'));
        err.code = info.code ? String(info.code) : 'E_HOST_CALL';
        throw err;
      }
      return env.value === undefined ? null : env.value;
    });
  }

  function okEnvelope(value) {
    try {
      return JSON.stringify({ok: true, value: value === undefined ? null : value});
    } catch (e) {
      return JSON.stringify({ok: false, error: {code: 'E_RESULT_SERIALIZE', name: 'Error', message: 'result is not JSON-serializable'}});
    }
  }

  function registerHandler(kind, id, handler) {
    if (typeof id !== 'string' || !id) throw makeError('E_INVALID_PARAM', kind + ' id must be a non-empty string');
    if (typeof handler !== 'function') throw makeError('E_INVALID_PARAM', kind + ' handler must be a function');
    __handlers[kind][id] = handler;
    return {
      dispose: function() {
        if (__handlers[kind][id] === handler) delete __handlers[kind][id];
      }
    };
  }

  var tweb = {
    sdkVersion: '0.1.0',
    plugin: Object.freeze({
      id: String(__meta.id || ''),
      version: String(__meta.version || ''),
      apiVersion: String(__meta.apiVersion || '')
    }),
    commands: Object.freeze({
      register: function(id, handler) { return registerHandler('commands', id, handler); }
    }),
    renderers: Object.freeze({
      register: function(id, handler) { return registerHandler('renderers', id, handler); }
    }),
    storage: Object.freeze({
      get: function(key) { return hostCall('storage.get', {key: key}); },
      set: function(key, value) { return hostCall('storage.set', {key: key, value: value}); },
      delete: function(key) { return hostCall('storage.delete', {key: key}); }
    }),
    settings: Object.freeze({
      get: function() { return hostCall('settings.get', {}); }
    }),
    events: Object.freeze({
      on: function(eventName, handler) {
        if (typeof eventName !== 'string' || !eventName) throw makeError('E_INVALID_PARAM', 'event name must be a non-empty string');
        if (eventName !== 'action' && eventName !== 'settings.changed' && eventName !== 'lifecycle') {
          throw makeError('E_EVENT_DENIED', 'event "' + eventName + '" is not in the allowed external event set');
        }
        if (typeof handler !== 'function') throw makeError('E_INVALID_PARAM', 'event handler must be a function');
        var list = __handlers.events[eventName] || (__handlers.events[eventName] = []);
        list.push(handler);
        return {
          dispose: function() {
            var index = list.indexOf(handler);
            if (index >= 0) list.splice(index, 1);
          }
        };
      }
    })
  };
  Object.defineProperty(globalThis, 'tweb', {value: tweb, writable: false, configurable: false, enumerable: true});

  function dispatch(method, paramsJson) {
    return Promise.resolve().then(function() {
      var params = paramsJson ? JSON.parse(paramsJson) : {};
      if (method === 'command.invoke') {
        var command = __handlers.commands[params.commandId];
        if (typeof command !== 'function') throw makeError('E_UNKNOWN_COMMAND', 'command "' + String(params.commandId) + '" is not registered');
        return Promise.resolve().then(function() { return command(params.input || {}); });
      }
      if (method === 'renderer.render') {
        var renderer = __handlers.renderers[params.rendererId];
        if (typeof renderer !== 'function') throw makeError('E_UNKNOWN_RENDERER', 'renderer "' + String(params.rendererId) + '" is not registered');
        return Promise.resolve().then(function() { return renderer(params.input || {}); });
      }
      if (method === 'event.dispatch') {
        var eventName = String(params.event || 'action');
        if (eventName !== 'action' && eventName !== 'settings.changed' && eventName !== 'lifecycle') {
          throw makeError('E_EVENT_DENIED', 'unsupported external event');
        }
        var handlers = __handlers.events[eventName] || [];
        var payload = params.payload || {};
        var chain = Promise.resolve();
        var last;
        for (var index = 0; index < handlers.length; index++) {
          (function(fn) {
            chain = chain.then(function() { return fn(payload); }).then(function(result) {
              if (result !== undefined) last = result;
            });
          })(handlers[index]);
        }
        return chain.then(function() { return last === undefined ? null : last; });
      }
      if (method === 'lifecycle.init') return null;
      throw makeError('E_UNKNOWN_METHOD', 'unknown method "' + String(method) + '"');
    }).then(function(value) {
      return okEnvelope(value);
    }, function(err) {
      return JSON.stringify({ok: false, error: errorInfo(err)});
    });
  }

  Object.defineProperty(globalThis, '__twebDispatch', {
    value: dispatch,
    writable: false,
    configurable: true,
    enumerable: false
  });
})();
`;
