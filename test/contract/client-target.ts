// What the client tests need to know of PostgreSQL. The tests are in the shared repository, the same for
// every database.

import { connect as connectLoader } from '../../src/connector.ts';
import { connect } from '../../src/index.ts';
import type { ClientTarget } from '../shared/client-tests.ts';
import { openTunnel } from '../shared/tunnel.ts';
import { sql, target, url } from './target.ts';

const as = (user: string, password: string): string => {
  const address = new URL(url());
  address.username = user;
  address.password = password;
  return address.href;
};

export const clientTarget: ClientTarget = {
  connect,
  url,
  nowhere: 'postgres://user:secret@127.0.0.1:1/none',
  lacks: [],
  loader: async location => await connectLoader(url(), location),
  reset: async () => {
    await target.reset();
  },
  async addUser(rights) {
    await sql(
      "DO $$ BEGIN IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'reader') THEN DROP OWNED BY reader; DROP ROLE reader; END IF; END $$",
    );
    await sql("CREATE ROLE reader LOGIN PASSWORD 'reader'");
    if (rights === 'read') {
      await sql(
        'GRANT USAGE ON SCHEMA zipcodekit TO reader; GRANT SELECT ON ALL TABLES IN SCHEMA zipcodekit TO reader',
      );
    }
    return as('reader', 'reader');
  },
  async breakPoints() {
    await sql('ALTER TABLE zipcodekit.points DROP COLUMN land_m2');
  },
  async addForeignPoints() {
    await sql(
      'CREATE SCHEMA zipcodekit; CREATE TABLE zipcodekit.points (id int)',
    );
  },
  tunnel: openTunnel,
};
