// The connection, and what its failures mean.

import { Client } from 'pg';
import { z } from 'zod';
import { ConnectorError, type ConnectorErrorCode } from 'zipcodekit';

type Value = string | number;

/** A connection that runs one statement after the other. */
export interface Database {
  /** Runs a statement, and gives its rows as the schema types them. */
  rows<Row extends z.ZodType>(
    row: Row,
    sql: string,
    values?: readonly Value[],
  ): Promise<readonly z.output<Row>[]>;
  /** The one row of a statement that always gives exactly one. */
  row<Row extends z.ZodType>(row: Row, sql: string): Promise<z.output<Row>>;
  run(sql: string, values?: readonly Value[]): Promise<void>;
  /** Runs the work in one transaction: all of it counts, or nothing. */
  transaction(work: () => Promise<void>): Promise<void>;
  close(): Promise<void>;
}

const UNREACHABLE =
  'No PostgreSQL server answers at the address in ZIPCODEKIT_URL.';
const DENIED =
  'PostgreSQL refuses the user, the password or the database. Look at ZIPCODEKIT_URL and --database.';

// By SQLSTATE, or by the error code of the network.
const MEANINGS: Readonly<
  Record<string, readonly [ConnectorErrorCode, string]>
> = {
  ECONNREFUSED: ['unreachable', UNREACHABLE],
  ENOTFOUND: ['unreachable', UNREACHABLE],
  ETIMEDOUT: ['unreachable', UNREACHABLE],
  EHOSTUNREACH: ['unreachable', UNREACHABLE],
  '28P01': ['denied', DENIED],
  '28000': ['denied', DENIED],
  '3D000': ['denied', DENIED],
  '42501': [
    'denied',
    'The user of the database may not do this. Ask its owner for the right, or have them run what "zipcodekit plan" prints, and then load with --data-only.',
  ],
  '0A000': [
    'not_supported',
    'The PostgreSQL server does not have PostGIS. Install PostGIS on the server.',
  ],
  '42P07': [
    'name_taken',
    'A table that this load needs is there already, and this tool did not make it for this part. Rename it, or choose another name with --tables.',
  ],
  '23503': [
    'in_use',
    'A foreign key of yours points at a ZIP that is not in the new data. Change or remove those rows, or give the foreign key ON DELETE SET NULL or CASCADE.',
  ],
};

const codeSchema = z.object({ code: z.string() });

// The same failure, in the words of the interface when it is an expected one.
function explain(error: Error): Error {
  const { data } = codeSchema.safeParse(error);
  const meaning = MEANINGS[data?.code ?? ''];
  return meaning === undefined ? error : new ConnectorError(...meaning, error);
}

type Query = (
  sql: string,
  values?: readonly Value[],
) => Promise<readonly object[]>;

async function inTransaction(
  query: Query,
  work: () => Promise<void>,
): Promise<void> {
  await query('BEGIN');
  try {
    await work();
    await query('COMMIT');
  } catch (caught) {
    await query('ROLLBACK');
    throw caught;
  }
}

const ADDRESS = /^(?<server>\w+:\/\/[^/?]*)(?:\/[^?]*)?(?<options>\?.*)?$/u;

// postgres://user:password@host/name?options, with another name in it.
function withDatabase(url: string, name?: string): string {
  if (name === undefined) {
    return url;
  }
  if (!ADDRESS.test(url)) {
    throw new ConnectorError(
      'not_supported',
      '--database needs an address in ZIPCODEKIT_URL that looks like postgres://user:password@host. Name the database in the address instead.',
    );
  }
  return url.replace(ADDRESS, `$<server>/${name}$<options>`);
}

async function connectTo(url: string, name?: string): Promise<Client> {
  const client = new Client({ connectionString: withDatabase(url, name) });
  // A connection that breaks between two statements. The next statement fails with it.
  client.on('error', () => {});
  await client.connect().catch((caught: Error) => {
    throw explain(caught);
  });
  return client;
}

const queryOn =
  (client: Readonly<Pick<Client, 'query'>>): Query =>
  async (sql, values = []) => {
    const result = await client.query(sql, values).catch((caught: Error) => {
      throw explain(caught);
    });
    return result.rows;
  };

/** Connects to the database at the address, or to the one with this name there. */
export async function openDatabase(
  url: string,
  name?: string,
): Promise<Database> {
  const client = await connectTo(url, name);
  const query = queryOn(client);
  return {
    async rows(row, sql, values) {
      return z.array(row).parse(await query(sql, values));
    },
    async row(row, sql) {
      const [only] = await query(sql);
      return row.parse(only);
    },
    async run(sql, values) {
      await query(sql, values);
    },
    async transaction(work) {
      await inTransaction(query, work);
    },
    async close() {
      await client.end();
    },
  };
}
