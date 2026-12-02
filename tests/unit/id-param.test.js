import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HttpError } from '../../src/server/lib/errors.js';
import { idParam } from '../../src/server/routes/clients.js';

const notFound = (error) => error instanceof HttpError && error.status === 404;

describe('idParam', () => {
  it('reads a positive whole number as a number', () => {
    assert.equal(idParam({ id: '7' }), 7);
    assert.equal(idParam({ id: '123456789012345' }), 123456789012345);
  });

  it('reads the segment under the name it is given', () => {
    assert.equal(idParam({ id: '1', questionId: '42' }, 'questionId'), 42);
  });

  it('answers 404 for zero, a leading zero, a sign, a fraction or a non-number', () => {
    for (const value of ['0', '007', '-1', '+1', '1.5', '1e3', 'abc', '', ' 1']) {
      assert.throws(() => idParam({ id: value }), notFound, `"${value}" should be a 404`);
    }
  });

  it('answers 404 for a number too long to be a safe id', () => {
    assert.throws(() => idParam({ id: '1234567890123456' }), notFound);
  });

  it('answers 404 when the segment is missing', () => {
    assert.throws(() => idParam({}), notFound);
    assert.throws(() => idParam({ id: '1' }, 'questionId'), notFound);
  });
});
