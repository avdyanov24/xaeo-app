import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  checkNewPassword,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '../../src/server/routes/auth.js';

const issuesOf = (password, field) => {
  try {
    checkNewPassword(password, field);
  } catch (error) {
    assert.equal(error.status, 422);
    assert.equal(error.code, 'validation_failed');
    return error.details.issues;
  }
  return [];
};

describe('checkNewPassword', () => {
  it('accepts a password exactly at the minimum and at the maximum length', () => {
    assert.deepEqual(issuesOf('a'.repeat(PASSWORD_MIN_LENGTH)), []);
    assert.deepEqual(issuesOf('a'.repeat(PASSWORD_MAX_LENGTH)), []);
  });

  it('rejects one character under the minimum and one over the maximum', () => {
    assert.deepEqual(issuesOf('a'.repeat(PASSWORD_MIN_LENGTH - 1)), [
      { field: 'password', message: 'must be at least 10 characters' },
    ]);
    assert.deepEqual(issuesOf('a'.repeat(PASSWORD_MAX_LENGTH + 1)), [
      { field: 'password', message: 'must be at most 200 characters' },
    ]);
  });

  it('rejects anything that is not a string', () => {
    for (const value of [undefined, null, 1234567890, ['a'.repeat(12)], { length: 12 }]) {
      assert.deepEqual(issuesOf(value), [{ field: 'password', message: 'must be a string' }]);
    }
  });

  it('reports the issue under the field name it is given', () => {
    assert.deepEqual(issuesOf('short', 'newPassword'), [
      { field: 'newPassword', message: 'must be at least 10 characters' },
    ]);
  });

  it('counts spaces: a password is raw input and is never trimmed', () => {
    assert.deepEqual(issuesOf(' '.repeat(PASSWORD_MIN_LENGTH)), []);
  });
});
