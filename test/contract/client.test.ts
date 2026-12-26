// The client against a real PostgreSQL: the tests that the client of every database passes, then
// what is particular to PostgreSQL.

import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'vitest';
import { connect } from '../../src/connector.ts';
import { openClient } from '../../src/index.ts';
import {
  type ClientTarget,
  clientTests,
  type YearOfData,
} from '../shared/client-tests.ts';
import { EVERYTHING, point } from '../shared/data.ts';
import { sql, target, url } from './target.ts';

const clientTarget: ClientTarget = {
  open: async location => await openClient({ url: url(), ...location }),
  openNowhere: async () =>
    await openClient({ url: 'postgres://user:secret@127.0.0.1:1/none' }),
  async load({ year, batches }: YearOfData, location) {
    const connector = await connect(url(), location);
    try {
      const parts = [...new Set(batches.map(({ part }) => part))];
      await connector.prepare(parts);
      const load = await connector.begin({ year, parts });
      for (const batch of batches) {
        await load.write(batch);
      }
      await load.commit();
    } finally {
      await connector.close();
    }
  },
  reset: async () => {
    await target.reset();
  },
};

describe('the shared client tests', () => {
  for (const { name, run } of clientTests(clientTarget)) {
    it(name, run);
  }
});

const load = async (...batches: YearOfData['batches']): Promise<void> => {
  await clientTarget.load({ year: 2030, batches });
};

const as = (user: string): string => {
  const address = new URL(url());
  address.username = user;
  address.password = 'reader';
  return address.href;
};

describe('the client of PostgreSQL', () => {
  beforeEach(async () => {
    await target.reset();
    await sql('DROP ROLE IF EXISTS reader');
    await sql("CREATE ROLE reader LOGIN PASSWORD 'reader'");
  });

  it('needs no more than the right to read', async () => {
    await load(...EVERYTHING);
    await sql(
      'GRANT USAGE ON SCHEMA zipcodekit TO reader; GRANT SELECT ON ALL TABLES IN SCHEMA zipcodekit TO reader',
    );
    const client = await openClient({ url: as('reader') });
    assert.deepEqual(await client.inState('WY'), ['82001', '82002']);
    await client.close();
    await sql('DROP OWNED BY reader');
  });

  it('says what a user lacks who may not read', async () => {
    await load(...EVERYTHING);
    await assert.rejects(openClient({ url: as('reader') }), {
      code: 'denied',
      message: /GRANT|grant/u,
    });
    await assert.rejects(openClient({ url: as('nobody') }), { code: 'denied' });
  });

  it('goes on after the server ends a connection that nobody uses', async () => {
    await load(...EVERYTHING);
    const client = await openClient({ url: url() });
    await sql(
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND datname = 'postgres' AND state = 'idle'",
    );
    assert.equal((await client.find('80001'))?.zip, '80001');
    await client.close();
  });

  it('does not take a table that was made and never filled for a loaded part', async () => {
    const connector = await connect(url());
    await connector.prepare(['points']);
    await connector.close();
    const client = await openClient({ url: url() });
    assert.deepEqual(await client.loaded(), {});
    await assert.rejects(client.find('80001'), { code: 'not_loaded' });
    await client.close();
  });

  it('says that the server could not answer', async () => {
    await load(...EVERYTHING);
    const client = await openClient({ url: url() });
    await sql('ALTER TABLE zipcodekit.points DROP COLUMN land_m2');
    await assert.rejects(client.find('80001'), { code: 'failed' });
    await client.close();
  });

  it('looks in the database that is named, in place of the one in the address', async () => {
    await assert.rejects(openClient({ url: url(), database: 'not_there' }), {
      code: 'denied',
    });
    await assert.rejects(openClient({ url: 'no address', database: 'maps' }), {
      code: 'not_supported',
    });
  });

  it('gives every digit of a coordinate', async () => {
    const ring = [
      [-104.123456789012, 39.123456789012],
      [-104.1, 39.123456789012],
      [-104.1, 39.2],
      [-104.123456789012, 39.123456789012],
    ] as const;
    const geometry = { type: 'MultiPolygon', coordinates: [[ring]] } as const;
    await load(
      { part: 'points', records: [point('80009', ring[0][0], ring[0][1])] },
      { part: 'boundaries', records: [{ zip: '80009', geometry }] },
    );
    const client = await openClient({ url: url() });
    assert.deepEqual(await client.boundary('80009'), geometry);
    assert.equal((await client.find('80009'))?.lon, ring[0][0]);
    await client.close();
  });
});
