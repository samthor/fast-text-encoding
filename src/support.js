// Buffer shims outside Node may mishandle malformed UTF-8 and lone surrogates.
export var hasBufferFrom = typeof process !== 'undefined' && process && process.versions &&
  process.versions.node && typeof Buffer === 'function' && Buffer.from;
