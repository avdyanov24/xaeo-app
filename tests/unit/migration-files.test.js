import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { loadMigrations } from '../../src/server/db/migrate.js';

describe('loadMigrations', () => {
  let dir;
  let dirUrl;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'xaeo-migrations-'));
    dirUrl = pathToFileURL(`${dir}/`);
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('returns migrations sorted by version with their SQL', () => {
    writeFileSync(join(dir, '002_second.sql'), 'SELECT 2;');
    writeFileSync(join(dir, '001_first.sql'), 'SELECT 1;');
    assert.deepEqual(loadMigrations(dirUrl), [
      { version: 1, name: '001_first.sql', sql: 'SELECT 1;' },
      { version: 2, name: '002_second.sql', sql: 'SELECT 2;' },
    ]);
  });

  it('ignores files that are not .sql', () => {
    writeFileSync(join(dir, '001_first.sql'), 'SELECT 1;');
    writeFileSync(join(dir, 'README.md'), 'notes');
    assert.equal(loadMigrations(dirUrl).length, 1);
  });

  it('rejects a .sql file whose name does not look like 001_name.sql', () => {
    writeFileSync(join(dir, 'add-users.sql'), 'SELECT 1;');
    assert.throws(() => loadMigrations(dirUrl), /must look like 001_name\.sql: add-users\.sql/);
  });

  it('ships migrations numbered from 1 without gaps or repeats', () => {
    const versions = loadMigrations().map((migration) => migration.version);
    assert.deepEqual(
      versions,
      versions.map((_, index) => index + 1),
    );
  });
});
