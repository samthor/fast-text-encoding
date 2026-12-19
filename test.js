/**
 * @fileoverview Test runner inside a Node environment.
 */

import {
  NativeTextEncoder,
  NativeTextDecoder,
} from './test-setup.js';

import './text.min.js';

import { decodeFallback, encodeFallback } from './src/lowlevel.js';

import test from 'node:test';
import * as assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

/**
 * @param {boolean} isNative
 * @param {typeof TextEncoder} TextEncoder
 * @param {typeof TextDecoder} TextDecoder
 */
export async function tests(isNative, TextEncoder, TextDecoder) {
  const dec = new TextDecoder();
  const enc = new TextEncoder('utf-8');

  console.info('running', { isNative, TextEncoder, TextDecoder });

  await test(isNative ? 'native suite' : 'polyfill suite', async (c) => {
    const test = c.test.bind(c);

    await test('really large string', async () => {
      const chunks = new Array(64);
      for (let i = 0; i < chunks.length; ++i) {
        const s = new Array(65535).fill('x'.charCodeAt(0));
        chunks[i] = s;
      }
      const s = chunks.join('');

      const buffer = enc.encode(s);
      const out = dec.decode(buffer);

      assert.strictEqual(out, s);
    });

    await test('decoder', async (c) => {
      const test = c.test.bind(c);

      await test('basic', () => {
        const buffer = new Uint8Array([104, 101, 108, 108, 111]);
        assert.strictEqual(dec.decode(buffer), 'hello', 'directly Uint8Array');
        assert.strictEqual(dec.decode(buffer.buffer), 'hello', 'pass underlying ArrayBuffer');
      });

      await test('UTF-8 boundary values', () => {
        const bytes = Uint8Array.of(0xc2, 0x80, 0xe0, 0xa0, 0x80, 0xed, 0x9f, 0xbf,
          0xf0, 0x90, 0x80, 0x80, 0xf4, 0x8f, 0xbf, 0xbf);
        assert.strictEqual(dec.decode(bytes), '\u0080\u0800\ud7ff\ud800\udc00\udbff\udfff');
      });

      await test('truncated UTF-8', () => {
        assert.strictEqual(dec.decode(Uint8Array.of(0xc2)), '\ufffd');
        assert.strictEqual(dec.decode(Uint8Array.of(0xe2, 0x82)), '\ufffd');
        assert.strictEqual(dec.decode(Uint8Array.of(0xf0, 0x90, 0x80)), '\ufffd');
      });

      await test('invalid continuations preserve the following character', () => {
        assert.strictEqual(dec.decode(Uint8Array.of(0xc2, 0x41)), '\ufffdA');
        assert.strictEqual(dec.decode(Uint8Array.of(0xe2, 0x82, 0xc2, 0xa2)), '\ufffd¢');
        assert.strictEqual(dec.decode(Uint8Array.of(0xf0, 0x90, 0x80, 0x41)), '\ufffdA');
      });

      await test('invalid leading bytes, overlong encodings and non-scalars', () => {
        assert.strictEqual(dec.decode(Uint8Array.of(0x80, 0xf5, 0xff)), '\ufffd\ufffd\ufffd');
        assert.strictEqual(dec.decode(Uint8Array.of(0xc0, 0x80)), '\ufffd\ufffd');
        assert.strictEqual(dec.decode(Uint8Array.of(0xe0, 0x9f, 0xbf)), '\ufffd\ufffd\ufffd');
        assert.strictEqual(dec.decode(Uint8Array.of(0xed, 0xa0, 0x80)), '\ufffd\ufffd\ufffd');
        assert.strictEqual(dec.decode(Uint8Array.of(0xf0, 0x8f, 0xbf, 0xbf)), '\ufffd\ufffd\ufffd\ufffd');
        assert.strictEqual(dec.decode(Uint8Array.of(0xf4, 0x90, 0x80, 0x80)), '\ufffd\ufffd\ufffd\ufffd');
      });

      await test('non-8 backing', () => {
        // If passed a Uint32Array, TextDecoder will still decode the real
        // underlying bytes. Source data must be aligned.
        const padded = new Uint8Array([104, 101, 108, 108, 111, 33, 46, 46]);
        const u32 = new Uint32Array(padded.buffer);
        assert.strictEqual(padded.length >> 2, u32.length, 'u32 must be 1/4 of real data');
        assert.strictEqual(dec.decode(u32), 'hello!..', 'pass Uint32Array');
        assert.strictEqual(dec.decode(u32.buffer), 'hello!..', 'pass Uint32Array\'s buffer');

        // Ensure that we don't parse larger typed arrays as uint8's. We expect
        // nulls here to pad out the remaining three bytes in every word.
        const u32raw = new Uint32Array([104, 105, 33, 46]);
        assert.strictEqual(dec.decode(u32raw), 'h\0\0\0i\0\0\0!\0\0\0.\0\0\0', 'u32 with nulls');
      });

      await test('arraylike', () => {
        const arr = [104, 101, 108, 108, 111];

        if (NativeTextEncoder === TextEncoder) {
          // Native can't take Array.
          assert.throws(() => dec.decode(arr));
        } else {
          // Polyfill can accept Array or array-like.
          assert.strictEqual(dec.decode(arr), 'hello', 'decode arraylike');
        }
      });

      await test('constructor', () => {
        assert.throws(() => {
          new TextDecoder('invalid');
        }, RangeError);

        if (!isNative) {
          assert.throws(() => {
            new TextDecoder('utf-8', { fatal: true });
          }, Error, 'unsupported', 'fatal is unsupported');
        }
      });

      await test('subarray', () => {
        const buffer = new Uint8Array([104, 101, 108, 108, 111]);
        const array = buffer.subarray(0, 4);
        assert.strictEqual(dec.decode(array), 'hell');
      });

      await test('null in middle', () => {
        const s = 'pad\x00pad';
        const buffer = new Uint8Array([112, 97, 100, 0, 112, 97, 100]);
        assert.deepEqual(dec.decode(buffer), s);
      });

      await test('null at ends', () => {
        const s = '\x00\x00?\x00\x00';
        const buffer = new Uint8Array([0, 0, 63, 0, 0]);
        assert.deepEqual(dec.decode(buffer), s);
      });

      // Since this is being run in Node, this should work.
      await test('nodejs encodings', () => {
        if (typeof window === 'undefined' && isNative) {
          new TextDecoder('utf-16le');
        } else {
          assert.throws(() => {
            new TextDecoder('utf-16le');
          });
        }
      });

    });

    await test('encoder', async (c) => {
      const test = c.test.bind(c);

      await test('basic', () => {
        const buffer = new Uint8Array([104, 101, 108, 108, 111]);
        assert.deepEqual(enc.encode('hello'), buffer);
      });

      await test('constructor', () => {
        const enc2 = new TextEncoder('literally anything can go here');
        const enc3 = new TextEncoder(new Object());

        // Despite having no difference in functionality, these should not be the
        // same object.
        assert.notEqual(enc, enc2);
        assert.notEqual(enc, enc3);
      });

      await test('unpaired surrogates', () => {
        assert.deepEqual(enc.encode('\ud800\ud800'), Uint8Array.of(0xef, 0xbf, 0xbd, 0xef, 0xbf, 0xbd));
        assert.deepEqual(enc.encode('\udc00A'), Uint8Array.of(0xef, 0xbf, 0xbd, 0x41));
        assert.deepEqual(enc.encode('\ud800\ud800\udc00'), Uint8Array.of(0xef, 0xbf, 0xbd, 0xf0, 0x90, 0x80, 0x80));
      });

      await test('ie11 .slice', () => {
        const originalSlice = Uint8Array.prototype.slice;
        try {
          Uint8Array.prototype.slice = null;
          assert.deepEqual(Uint8Array.prototype.slice, null);

          // Confirms that the method works even without .slice.
          const buffer = new Uint8Array([194, 161]);
          assert.deepEqual(enc.encode('¡'), buffer);

        } finally {
          Uint8Array.prototype.slice = originalSlice;
        }
      });

      await test('null in middle', () => {
        const s = 'pad\x00pad';
        const buffer = new Uint8Array([112, 97, 100, 0, 112, 97, 100]);
        assert.deepEqual(enc.encode(s), buffer);
      });

      await test('null at ends', () => {
        const s = '\x00\x00?\x00\x00';
        const buffer = new Uint8Array([0, 0, 63, 0, 0]);
        assert.deepEqual(enc.encode(s), buffer);
      });

    });

  });

}


await test('a Buffer shim outside Node does not override UTF-8 handling', () => {
  const scope = { Buffer, Uint8Array, process: { versions: {} } };
  runInNewContext(readFileSync(new URL('./text.min.js', import.meta.url), 'utf8'), scope);

  const encoded = new scope.TextEncoder().encode('\ud800\ud800');
  assert.deepStrictEqual(encoded, Uint8Array.of(0xef, 0xbf, 0xbd, 0xef, 0xbf, 0xbd));
  assert.strictEqual(new scope.TextDecoder().decode(Uint8Array.of(0xf0, 0x90, 0x80)), '\ufffd');
});

await test('always lowlevel', () => {
  const src = 'hello there ƒåcé zing';

  const b = encodeFallback(src);
  const out = decodeFallback(b);

  assert.equal(src, out);
});




await tests(true, NativeTextEncoder, NativeTextDecoder);
await tests(true, TextEncoder, TextDecoder);

const originalBuffer = globalThis.Buffer;
try {
  globalThis.scope = {};
  // Changing Buffer.from itself can break the Node test runner.
  globalThis.Buffer = undefined;
  await import('./src/polyfill.js');
} finally {
  globalThis.Buffer = originalBuffer;
}
await tests(false, globalThis.scope.TextEncoder, globalThis.scope.TextDecoder);
