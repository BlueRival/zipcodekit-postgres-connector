// The connector against a real PostgreSQL: the test kit of the core, then what is particular
// to PostgreSQL.

import assert from 'node:assert/strict';
import { Client } from 'pg';
import { beforeEach, describe, it } from 'vitest';
import type { Batch, Connector } from 'zipcodekit';
import { databaseTests } from 'zipcodekit/test-kit';
import { connect } from '../../src/connector.ts';
import { sql, target } from './target.ts';

describe('the test kit', () => {
  for (const { name, run } of databaseTests(target)) {
    it(name, run);
  }
});

const points = (...zips: readonly string[]): Batch => ({
  part: 'points',
  records: zips.map(zip => ({ zip, lon: 0, lat: 0, landM2: 1, waterM2: 0 })),
});

async function using(
  work: (connector: Connector) => Promise<void>,
): Promise<void> {
  const connector = await target.connect();
  try {
    await work(connector);
  } finally {
    await connector.close();
  }
}

async function load(...zips: readonly string[]): Promise<void> {
  await using(async connector => {
    await connector.prepare(['points']);
    const started = await connector.begin({ year: 2030, parts: ['points'] });
    await started.write(points(...zips));
    try {
      await started.commit();
    } catch (caught) {
      await started.rollback();
      throw caught;
    }
  });
}

const hasCode =
  (code: string) =>
  (error: Readonly<Error>): boolean =>
    'code' in error && error.code === code;

describe('a load', () => {
  beforeEach(async () => {
    await target.reset();
  });

  it('writes no row again that did not change', async () => {
    const rows = 'SELECT zip, xmin::text FROM zipcodekit.points ORDER BY zip';
    await load('00001', '00002');
    const before = await sql(rows);
    await load('00001', '00002');
    assert.deepEqual(await sql(rows), before);
  });
});

describe('the destination', () => {
  beforeEach(async () => {
    await target.reset();
    await sql('DROP DATABASE IF EXISTS "other-zips"');
    await sql('CREATE DATABASE "other-zips"');
  });

  const inOther = new URL(process.env['ZIPCODEKIT_TEST_URL'] ?? '');
  inOther.pathname = '/other-zips';

  it('is another database, a schema of the person, and names that need quotes', async () => {
    const other = new Client({ connectionString: inOther.href });
    await other.connect();
    try {
      await other.query('CREATE SCHEMA "Shared"');
      await other.query('CREATE TABLE "Shared".parts (mine text)');
      const connector = await target.connect({
        database: 'other-zips',
        schema: 'Shared',
        tables: { points: 'order', states: 'My-States' },
      });
      try {
        await connector.prepare(['points', 'states', 'counties']);
        const started = await connector.begin({
          year: 2030,
          parts: ['points'],
        });
        await started.write(points('00001'));
        await started.commit();
        assert.deepEqual(connector.tables, {
          points: 'Shared.order',
          states: 'Shared.My-States',
          counties: 'Shared.zipcodekit_counties',
          boundaries: 'Shared.zipcodekit_boundaries',
        });
        assert.deepEqual(await connector.live(), { points: 2030 });
      } finally {
        await connector.close();
      }
      const { rows } = await other.query('SELECT zip FROM "Shared"."order"');
      assert.deepEqual(rows, [{ zip: '00001' }]);
    } finally {
      await other.end();
    }
    assert.deepEqual(
      await sql("SELECT FROM pg_namespace WHERE nspname = 'zipcodekit'"),
      [],
    );
  });

  it('is refused when the address has no place for a database', async () => {
    await assert.rejects(
      connect('/var/run/postgresql zips', { database: 'geo' }),
      hasCode('not_supported'),
    );
  });
});

describe('a database without PostGIS', () => {
  beforeEach(async () => {
    await target.reset();
    await sql('DROP EXTENSION IF EXISTS postgis CASCADE');
  });

  it('gets it from prepare', async () => {
    await using(async connector => {
      const [, extension] = await connector.plan(['points']);
      assert.equal(extension, 'CREATE EXTENSION postgis;');
      await connector.prepare(['points']);
      assert.deepEqual(await connector.plan(['points']), []);
      assert.deepEqual(await connector.live(), {});
    });
  });
});
