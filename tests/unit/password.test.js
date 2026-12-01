import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hashPassword, needsRehash, verifyPassword } from '../../src/server/lib/password.js';

describe('password hashing', () => {
  it('verifies the right password and rejects a wrong one', async () => {
    const hash = await hashPassword('correct horse battery staple');
    assert.match(hash, /^scrypt\$32768\$8\$1\$[\w-]+\$[\w-]+$/);
    assert.equal(await verifyPassword('correct horse battery staple', hash), true);
    assert.equal(await verifyPassword('correct horse battery stapler', hash), false);
  });

  it('salts every hash', async () => {
    const [a, b] = await Promise.all([hashPassword('same'), hashPassword('same')]);
    assert.notEqual(a, b);
  });

  it('treats Unicode forms of the same password as equal', async () => {
    const hash = await hashPassword('café-pass');
    assert.equal(await verifyPassword('café-pass', hash), true);
  });

  it('accepts a decomposed password against a hash of the composed form', async () => {
    const composed = 'caf\u00e9-pass';
    const decomposed = 'cafe\u0301-pass';
    assert.notEqual(composed, decomposed);
    const hash = await hashPassword(composed);
    assert.equal(await verifyPassword(decomposed, hash), true);
    assert.equal(await verifyPassword('cafe-pass', hash), false);
  });

  it('returns false for malformed hashes instead of throwing', async () => {
    for (const stored of ['', 'plain', 'scrypt$x$8$1$aa$bb', 'bcrypt$1$2$3$4$5', null]) {
      assert.equal(await verifyPassword('anything', stored), false);
    }
  });

  it('rejects a hash whose key is the wrong length instead of comparing it', async () => {
    const hash = await hashPassword('pw', { N: 1024, r: 8, p: 1 });
    const parts = hash.split('$');
    parts[5] = parts[5].slice(0, -4);
    assert.equal(await verifyPassword('pw', parts.join('$')), false);
  });

  it('returns false for scrypt parameters node:crypto would reject or that would exhaust memory', async () => {
    const key = Buffer.alloc(64).toString('base64url');
    const salt = Buffer.from('salt').toString('base64url');
    const withParams = (N, r, p) => ['scrypt', N, r, p, salt, key].join('$');
    for (const stored of [
      withParams(3, 8, 1), // N is not a power of two
      withParams(-1, 8, 1),
      withParams(1, 8, 1), // N must be above 1
      withParams(2 ** 30, 8, 1), // would allocate gigabytes
      withParams(1024, 0, 1),
      withParams(1024, 8, 0),
      withParams(1024, 8, 1e6),
    ]) {
      assert.equal(await verifyPassword('anything', stored), false);
    }
  });

  it('flags hashes made with weaker parameters for rehashing', async () => {
    const weak = await hashPassword('pw', { N: 1024, r: 8, p: 1 });
    assert.equal(await verifyPassword('pw', weak), true);
    assert.equal(needsRehash(weak), true);
    assert.equal(needsRehash(await hashPassword('pw')), false);
  });

  it('flags a hash for rehashing when only r or p is weaker, or when it is not a scrypt hash', async () => {
    const current = (await hashPassword('pw')).split('$');
    const withParams = (index, value) => current.map((part, i) => (i === index ? value : part));
    assert.equal(needsRehash(withParams(2, 4).join('$')), true, 'weaker r');
    assert.equal(needsRehash(withParams(3, 0).join('$')), true, 'weaker p');
    assert.equal(needsRehash(withParams(1, 2 ** 16).join('$')), false, 'stronger N is kept');
    assert.equal(needsRehash('bcrypt$12$x'), true);
    assert.equal(needsRehash(undefined), true);
  });
});
