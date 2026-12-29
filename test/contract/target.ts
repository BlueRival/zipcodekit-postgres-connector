// The real database, as the test kit of the core wants it. The queries are those of the
// README, so what people copy from there is what is tested.

import { readFileSync } from 'node:fs';
import { Client } from 'pg';
import { z } from 'zod';
import { PARTS, type Tables } from 'zipcodekit';
import {
  type Place,
  type Queries,
  type ReadPart,
  type DatabaseTarget,
} from 'zipcodekit/test-kit';
import { connect } from '../../src/connector.ts';

const METERS = 1000;

export const url = (): string =>
  z.string().parse(process.env['ZIPCODEKIT_TEST_URL']);

const [zipQuery, stateQuery, nearQuery, atQuery] = z
  .tuple([z.string(), z.string(), z.string(), z.string()])
  .parse(
    Array.from(
      readFileSync('README.md', 'utf8').matchAll(/```sql\n(?<sql>[^`]+)```/gu),
      match => match.groups?.['sql'],
    ),
  );

/** Runs a statement on a connection of its own, as another program would. */
export async function sql(
  text: string,
  values: readonly (string | number)[] = [],
): Promise<readonly object[]> {
  const client = new Client({ connectionString: url() });
  await client.connect();
  try {
    return (await client.query(text, values)).rows;
  } finally {
    await client.end();
  }
}

const zipsOf = (rows: readonly object[]): readonly string[] =>
  z
    .array(z.object({ zip: z.string() }))
    .parse(rows)
    .map(row => row.zip);

const zips = async (
  text: string,
  values: readonly (string | number)[],
): Promise<readonly string[]> => zipsOf(await sql(text, values));

// The query of the README, asked of tables with other names.
const withTables = (query: string, tables: Tables): string =>
  PARTS.reduce((text, part) => {
    const name = tables[part];
    return name === undefined
      ? text
      : text.replaceAll(`zipcodekit.${part}`, `zipcodekit.${name}`);
  }, query);

const zipSchema = z.tuple([
  z.object({
    lon: z.number(),
    lat: z.number(),
    tags: z.array(z.string()).readonly(),
  }),
]);

async function findZip(
  zip: string,
  tables: Tables,
): Promise<(Place & { readonly tags: readonly string[] }) | undefined> {
  const rows = await sql(withTables(zipQuery, tables), [zip]);
  return rows.length === 0 ? undefined : zipSchema.parse(rows)[0];
}

const queriesOf = (tables: Tables): Queries => ({
  async zip(zip) {
    const found = await findZip(zip, tables);
    return found === undefined ? undefined : { lon: found.lon, lat: found.lat };
  },
  tags: async zip => (await findZip(zip, tables))?.tags,
  inState: async state => await zips(withTables(stateQuery, tables), [state]),
  near: async ({ lon, lat }, kilometers) =>
    await zips(withTables(nearQuery, tables), [lon, lat, kilometers * METERS]),
  at: async ({ lon, lat }) =>
    await zips(withTables(atQuery, tables), [lon, lat]),
});

const withPassword = (password: string): string => {
  const address = new URL(url());
  address.password = password;
  return address.href;
};

const OTHER = 'other-zips';

// In the other database.
async function inOther(text: string): Promise<readonly object[]> {
  const address = new URL(url());
  address.pathname = `/${OTHER}`;
  const client = new Client({ connectionString: address.href });
  await client.connect();
  try {
    return (await client.query(text)).rows;
  } finally {
    await client.end();
  }
}

// PostgreSQL gives a bigint as a text.
const area = z.coerce.number();
const recordSchema = z.array(
  z
    .looseObject({ ['land_m2']: area, ['water_m2']: area })
    .transform(({ ['land_m2']: landM2, ['water_m2']: waterM2, ...rest }) => ({
      ...rest,
      landM2,
      waterM2,
    })),
);
const COLUMNS: Readonly<Record<ReadPart, string>> = {
  points: 'zip, lon, lat, tags',
  states: 'zip, state, fips, name',
  counties: 'zip, county, name, state',
};

export const target: DatabaseTarget = {
  connect: async destination => await connect(url(), destination),
  async reset() {
    await sql('DROP SCHEMA IF EXISTS zipcodekit CASCADE');
    await sql('DROP SCHEMA IF EXISTS mine CASCADE');
  },
  async markNewer() {
    await sql('UPDATE zipcodekit.parts SET layout = 1000');
  },
  connectTo: async address => await connect(address),
  nowhere: 'postgres://user:secret@127.0.0.1:1/zips',
  wrongPassword: () => withPassword('wrong'),
  records: async part =>
    recordSchema.parse(
      await sql(
        `SELECT ${COLUMNS[part]}, land_m2, water_m2 FROM zipcodekit.${part}`,
      ),
    ),
  async runPlan(steps) {
    await sql(steps.join('\n'));
  },
  async addForeignPoints() {
    await sql(
      "CREATE SCHEMA zipcodekit; CREATE TABLE zipcodekit.points (mine text); INSERT INTO zipcodekit.points VALUES ('mine')",
    );
    return async () =>
      (await sql("SELECT FROM zipcodekit.points WHERE mine = 'mine'"))
        .length === 1;
  },
  elsewhere: {
    destination: { database: OTHER, tables: { points: 'order' } },
    url() {
      const address = new URL(url());
      address.pathname = `/${OTHER}`;
      return address.href;
    },
    async make() {
      await sql(`DROP DATABASE IF EXISTS "${OTHER}"`);
      await sql(`CREATE DATABASE "${OTHER}"`);
    },
    async remove() {
      await sql(`DROP DATABASE "${OTHER}"`);
    },
    zips: async () =>
      zipsOf(await inOther('SELECT zip FROM zipcodekit."order"')),
  },
  refusedDestinations: [
    { destination: { database: 'nowhere' }, code: 'denied' },
  ],
  async addView() {
    await sql(
      'CREATE SCHEMA mine; CREATE VIEW mine.zips AS SELECT zip FROM zipcodekit.points',
    );
    return async () => await zips('SELECT zip FROM mine.zips ORDER BY zip', []);
  },
  async addReference(zip) {
    await sql(
      `CREATE SCHEMA mine; CREATE TABLE mine.shops (zip text REFERENCES zipcodekit.points); INSERT INTO mine.shops VALUES ('${zip}')`,
    );
  },
  async cutLoad() {
    await sql(
      'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND datname = current_database()',
    );
  },
  lock: undefined,
  badBoundary: undefined,
  queries: queriesOf({}),
  queriesOf,
};
