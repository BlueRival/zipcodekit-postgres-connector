// The real database, as the test kit of the core wants it. The queries are those of the
// README, so what people copy from there is what is tested.

import { readFileSync } from 'node:fs';
import { Client } from 'pg';
import { z } from 'zod';
import { PARTS, type Tables } from 'zipcodekit';
import { type Place, type Queries, type TestTarget } from 'zipcodekit/test-kit';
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

const zips = async (
  text: string,
  values: readonly (string | number)[],
): Promise<readonly string[]> =>
  z
    .array(z.object({ zip: z.string() }))
    .parse(await sql(text, values))
    .map(row => row.zip);

// The query of the README, asked of tables with other names.
const withTables = (query: string, tables: Tables): string =>
  PARTS.reduce((text, part) => {
    const name = tables[part];
    return name === undefined
      ? text
      : text.replaceAll(`zipcodekit.${part}`, `zipcodekit.${name}`);
  }, query);

const queriesOf = (tables: Tables): Queries => ({
  async zip(zip): Promise<Place | undefined> {
    return z
      .array(z.object({ lon: z.number(), lat: z.number() }))
      .parse(await sql(withTables(zipQuery, tables), [zip]))[0];
  },
  inState: async state => await zips(withTables(stateQuery, tables), [state]),
  near: async ({ lon, lat }, kilometers) =>
    await zips(withTables(nearQuery, tables), [lon, lat, kilometers * METERS]),
  at: async ({ lon, lat }) =>
    await zips(withTables(atQuery, tables), [lon, lat]),
});

export const target: TestTarget = {
  connect: async destination => await connect(url(), destination),
  async reset() {
    await sql('DROP SCHEMA IF EXISTS zipcodekit CASCADE');
    await sql('DROP SCHEMA IF EXISTS mine CASCADE');
  },
  async markNewer() {
    await sql('UPDATE zipcodekit.parts SET layout = 1000');
  },
  queries: queriesOf({}),
  queriesOf,
};
