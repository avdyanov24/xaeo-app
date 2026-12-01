import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HttpError } from '../../src/server/lib/errors.js';
import { validate } from '../../src/server/lib/validate.js';

const schema = {
  name: { type: 'string', required: true, min: 2, max: 20 },
  email: { type: 'email' },
  limit: { type: 'integer', min: 1, max: 100, default: 20 },
  status: { type: 'enum', values: ['open', 'done'] },
  archived: { type: 'boolean' },
};

describe('validate', () => {
  it('trims strings, coerces integer strings, applies defaults and drops unknown fields', () => {
    const result = validate(schema, { name: '  Northside  ', extra: 'x', archived: false });
    assert.deepEqual(result, { name: 'Northside', limit: 20, archived: false });
    assert.equal(validate(schema, { name: 'ab', limit: '50' }).limit, 50);
  });

  it('lists every issue in a 422 error', () => {
    try {
      validate(schema, { email: 'nope', limit: 0, status: 'later', archived: 'yes' });
      assert.fail('expected validate to throw');
    } catch (error) {
      assert.ok(error instanceof HttpError);
      assert.equal(error.status, 422);
      assert.equal(error.code, 'validation_failed');
      assert.deepEqual(
        error.details.issues.map((i) => i.field),
        ['name', 'email', 'limit', 'status', 'archived'],
      );
    }
  });

  it('enforces string length bounds', () => {
    assert.throws(() => validate(schema, { name: 'a' }), HttpError);
    assert.throws(() => validate(schema, { name: 'a'.repeat(21) }), HttpError);
  });

  it('treats a non-object body as empty input', () => {
    assert.throws(() => validate(schema, ['Northside']), HttpError);
    assert.throws(() => validate(schema, null), HttpError);
  });
});

describe('validate rule types', () => {
  const issuesOf = (rules, input) => {
    try {
      validate(rules, input);
    } catch (error) {
      return error.details.issues;
    }
    return [];
  };

  it('checks a string against its pattern', () => {
    const rules = { code: { type: 'string', pattern: /^[a-z]+$/ } };
    assert.deepEqual(validate(rules, { code: 'abc' }), { code: 'abc' });
    assert.deepEqual(issuesOf(rules, { code: 'ab1' }), [
      { field: 'code', message: 'has an invalid format' },
    ]);
  });

  it('leaves a raw value exactly as sent, without trimming it', () => {
    const rules = { body: { type: 'raw' } };
    assert.deepEqual(validate(rules, { body: '  keep me  ' }), { body: '  keep me  ' });
    assert.deepEqual(validate(rules, { body: { nested: [1] } }), { body: { nested: [1] } });
  });

  it('rejects a string where an integer is expected and a number that is not whole', () => {
    const rules = { limit: { type: 'integer' } };
    assert.equal(issuesOf(rules, { limit: 'ten' })[0].message, 'must be an integer');
    assert.equal(issuesOf(rules, { limit: 1.5 })[0].message, 'must be an integer');
  });

  it('names the bound an integer breaks', () => {
    const rules = { limit: { type: 'integer', min: 1, max: 100 } };
    assert.equal(issuesOf(rules, { limit: 0 })[0].message, 'must be at least 1');
    assert.equal(issuesOf(rules, { limit: '101' })[0].message, 'must be at most 100');
  });

  it('names the values an enum accepts', () => {
    const rules = { status: { type: 'enum', values: ['open', 'done'] } };
    assert.equal(issuesOf(rules, { status: 'later' })[0].message, 'must be one of: open, done');
  });

  it('accepts a trimmed email address and names the format when it is wrong', () => {
    const rules = { email: { type: 'email', required: true } };
    assert.deepEqual(validate(rules, { email: '  owner@brightline.test ' }), {
      email: 'owner@brightline.test',
    });
    for (const email of ['owner', 'owner@', '@brightline.test', 'own er@brightline.test']) {
      assert.deepEqual(issuesOf(rules, { email }), [
        { field: 'email', message: 'must be an email address' },
      ]);
    }
  });

  it('keeps zero and false as provided values rather than missing ones', () => {
    const rules = {
      offset: { type: 'integer', min: 0, default: 10 },
      archived: { type: 'boolean', required: true },
    };
    assert.deepEqual(validate(rules, { offset: 0, archived: false }), {
      offset: 0,
      archived: false,
    });
    assert.deepEqual(validate(rules, { offset: '0', archived: false }).offset, 0);
  });

  it('rejects integer strings that carry a decimal point, text or an exponent', () => {
    const rules = { limit: { type: 'integer' } };
    for (const limit of ['1.5', '12abc', '1e3']) {
      assert.deepEqual(issuesOf(rules, { limit }), [
        { field: 'limit', message: 'must be an integer' },
      ]);
    }
  });

  it('names the wrong type for strings and booleans sent as another type', () => {
    const rules = {
      name: { type: 'string' },
      email: { type: 'email' },
      archived: { type: 'boolean' },
    };
    assert.deepEqual(issuesOf(rules, { name: 42, email: ['a@b.co'], archived: 'true' }), [
      { field: 'name', message: 'must be a string' },
      { field: 'email', message: 'must be a string' },
      { field: 'archived', message: 'must be true or false' },
    ]);
  });

  it('treats an empty string as missing', () => {
    const rules = { name: { type: 'string', required: true } };
    assert.deepEqual(issuesOf(rules, { name: '   ' }), [{ field: 'name', message: 'is required' }]);
  });

  it('refuses a schema with a rule type it does not know', () => {
    assert.throws(() => validate({ x: { type: 'date' } }, { x: '2026-11-29' }), {
      message: 'Unknown validation type: date',
    });
  });
});
