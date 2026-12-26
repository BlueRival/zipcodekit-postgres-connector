// The connector against a real PostgreSQL: the test kit of the core, then what is particular
// to PostgreSQL.

import assert from 'node:assert/strict';
import { Client } from 'pg';
import { beforeEach, describe, it } from 'vitest';
import type { Batch, Connector } from 'zipcodekit';
import { connectorTests } from 'zipcodekit/test-kit';
import { connect } from '../../src/connector.ts';
import { sql, target } from './target.ts';

describe('the test kit', () => {
  for (const { name, run } of connectorTests(target)) {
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

describe('the tables of the person', () => {
  beforeEach(async () => {
    await target.reset();
  });

  it('keep their views and foreign keys through a load', async () => {
    await load('00001', '00002');
    await sql('CREATE SCHEMA mine');
    await sql('CREATE VIEW mine.zips AS SELECT zip FROM zipcodekit.points');
    await sql(
      'CREATE TABLE mine.shops (zip text REFERENCES zipcodekit.points)',
    );
    await sql("INSERT INTO mine.shops VALUES ('00001')");
    await load('00001', '00003');
    assert.deepEqual(await sql('SELECT zip FROM mine.zips ORDER BY zip'), [
      { zip: '00001' },
      { zip: '00003' },
    ]);
  });

  it('stop a load that would remove a ZIP they point at', async () => {
    await load('00001');
    await sql('CREATE SCHEMA mine');
    await sql(
      'CREATE TABLE mine.shops (zip text REFERENCES zipcodekit.points)',
    );
    await sql("INSERT INTO mine.shops VALUES ('00001')");
    await assert.rejects(load('00002'), hasCode('in_use'));
    assert.deepEqual(await sql('SELECT zip FROM zipcodekit.points'), [
      { zip: '00001' },
    ]);
  });

  it('are not touched when one has the name of a table of the connector', async () => {
    await sql('CREATE SCHEMA zipcodekit');
    await sql('CREATE TABLE zipcodekit.points (mine text)');
    await using(async connector => {
      await assert.rejects(
        connector.prepare(['points']),
        hasCode('name_taken'),
      );
    });
    assert.deepEqual(await sql('SELECT mine FROM zipcodekit.points'), []);
  });
});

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

  it('that loses its connection fails, and leaves the live data alone', async () => {
    await load('00001');
    const connector = await target.connect();
    const started = await connector.begin({ year: 2031, parts: ['points'] });
    await started.write(points('00002'));
    await sql(
      'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND datname = current_database()',
    );
    await assert.rejects(started.commit());
    assert.deepEqual(await sql('SELECT zip FROM zipcodekit.points'), [
      { zip: '00001' },
    ]);
    await load('00003');
  });

  it('works for a person who runs the plan by hand', async () => {
    await using(async connector => {
      await sql((await connector.plan(['points', 'states'])).join('\n'));
      assert.deepEqual(await connector.plan(['points', 'states']), []);
    });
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

  it('is refused when there is no such database', async () => {
    await assert.rejects(
      target.connect({ database: 'nowhere' }),
      hasCode('denied'),
    );
  });
});

describe('the same counties twice', () => {
  it('are there once', async () => {
    await target.reset();
    const areas = { landM2: 1, waterM2: 0 };
    const records = ['08001', '08059'].map(county => ({
      zip: '00001',
      county,
      name: 'A',
      state: 'CO',
      ...areas,
    }));
    for (const year of [2030, 2031]) {
      await using(async connector => {
        await connector.prepare(['counties']);
        const started = await connector.begin({ year, parts: ['counties'] });
        await started.write({ part: 'counties', records });
        await started.commit();
      });
    }
    assert.equal((await sql('SELECT FROM zipcodekit.counties')).length, 2);
  });
});

describe('connect', () => {
  it('says that no server answers, and never prints the address', async () => {
    await assert.rejects(
      connect('postgres://user:secret@127.0.0.1:1/zips'),
      (error: Readonly<Error>) =>
        hasCode('unreachable')(error) && !error.message.includes('secret'),
    );
  });

  it('says that the server refuses the user', async () => {
    const wrong = new URL(process.env['ZIPCODEKIT_TEST_URL'] ?? '');
    wrong.password = 'wrong';
    await assert.rejects(connect(wrong.href), hasCode('denied'));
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
