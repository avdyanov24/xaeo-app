import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseCookies, serializeCookie } from '../../src/server/http/cookies.js';

describe('cookies', () => {
  it('parses a Cookie header', () => {
    assert.deepEqual(parseCookies('a=1; b="two"; c=x%20y'), { a: '1', b: 'two', c: 'x y' });
  });

  it('skips malformed pairs and keeps the first of repeated names', () => {
    assert.deepEqual(parseCookies('junk; =v; a=1; a=2; bad=%E0%A4%A'), { a: '1' });
    assert.deepEqual(parseCookies(undefined), {});
  });

  it('returns nothing for an empty or whitespace-only header', () => {
    assert.deepEqual(parseCookies(''), {});
    assert.deepEqual(parseCookies('   ;  ; '), {});
  });

  it('trims spaces around names and values', () => {
    assert.deepEqual(parseCookies('  a = 1 ;b=  two  '), { a: '1', b: 'two' });
  });

  it('keeps an equals sign inside a cookie value', () => {
    assert.deepEqual(parseCookies('token=abc==; other=1'), { token: 'abc==', other: '1' });
  });

  it('keeps a cookie whose name is also an Object property', () => {
    assert.deepEqual(parseCookies('toString=1; constructor=2'), {
      toString: '1',
      constructor: '2',
    });
  });

  it('serialises with safe defaults', () => {
    assert.equal(serializeCookie('s', 'a b'), 's=a%20b; Path=/; HttpOnly; SameSite=Lax');
  });

  it('adds Max-Age and Secure when asked', () => {
    assert.equal(
      serializeCookie('s', '', { maxAgeSeconds: -5, secure: true, sameSite: 'Strict' }),
      's=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict',
    );
  });

  it('rounds a fractional Max-Age down and honours path and httpOnly overrides', () => {
    assert.equal(
      serializeCookie('s', 'v', { maxAgeSeconds: 59.9, httpOnly: false, path: '/app' }),
      's=v; Path=/app; Max-Age=59; SameSite=Lax',
    );
  });

  it('percent-encodes characters that would break the header', () => {
    const header = serializeCookie('s', 'a;b,c=d');
    assert.equal(header.split('; ')[0], 's=a%3Bb%2Cc%3Dd');
    assert.deepEqual(parseCookies(header.split('; ')[0]), { s: 'a;b,c=d' });
  });
});
