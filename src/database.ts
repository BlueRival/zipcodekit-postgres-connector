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
  'PostgreSQL refuses the user, the password or the database in ZIPCODEKIT_URL.';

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
    'The schema zipcodekit has a table that this tool did not make. Rename or move it.',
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

async function connectTo(url: string): Promise<Client> {
  const client = new Client({ connectionString: url });
  // A connection that breaks between two statements. The next statement fails with it.
  client.on('error', () => {});
  await client.connect().catch((caught: Error) => {
    throw explain(caught);
  });
  return client;
}

/** Connects to the database at the address. */
export async function openDatabase(url: string): Promise<Database> {
  const client = await connectTo(url);
  const query: Query = async (sql, values = []) => {
    const result = await client.query(sql, values).catch((caught: Error) => {
      throw explain(caught);
    });
    return result.rows;
  };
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
