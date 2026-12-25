// One load. Records go into tables of their own first. The commit brings the live tables in
// line with them in one transaction, row by row: a table is never replaced, so views and
// foreign keys that point at it stay as they are.

import type { Batch, Dataset, Load, Part } from 'zipcodekit';
import type { Database } from './database.ts';
import { SHAPES } from './layout.ts';
import type { Names } from './names.ts';

const insertRecords = ({ loading }: Names, part: Part): string => {
  const { columns, values, record } = SHAPES[part];
  return `INSERT INTO ${loading(part)} (${columns.join(', ')}) SELECT ${values} FROM json_to_recordset($1::json) AS r(${record})`;
};

const deleteGone = ({ live, loading }: Names, part: Part): string => {
  const same = SHAPES[part].key
    .map(column => `n.${column} = o.${column}`)
    .join(' AND ');
  return `DELETE FROM ${live(part)} AS o WHERE NOT EXISTS (SELECT FROM ${loading(part)} AS n WHERE ${same})`;
};

// A row that did not change is not written again.
const upsert = ({ live, loading }: Names, part: Part): string => {
  const { key, columns } = SHAPES[part];
  const list = columns.join(', ');
  const rest = columns.filter(column => !key.includes(column));
  const set = rest.map(column => `${column} = EXCLUDED.${column}`).join(', ');
  const old = rest.map(column => `o.${column}`).join(', ');
  const next = rest.map(column => `EXCLUDED.${column}`).join(', ');
  return `INSERT INTO ${live(part)} AS o (${list}) SELECT ${list} FROM ${loading(part)} ON CONFLICT (${key.join(', ')}) DO UPDATE SET ${set} WHERE (${old}) IS DISTINCT FROM (${next})`;
};

/** Removes what a load has left. */
export async function clear(
  database: Database,
  names: Names,
  parts: readonly Part[],
): Promise<void> {
  for (const part of parts) {
    await database.run(`DROP TABLE IF EXISTS ${names.loading(part)}`);
  }
}

async function publish(
  database: Database,
  names: Names,
  { year, parts }: Dataset,
): Promise<void> {
  await database.transaction(async () => {
    for (const part of parts) {
      await database.run(deleteGone(names, part));
      await database.run(upsert(names, part));
      await database.run(
        `UPDATE ${names.ledger} SET year = $1 WHERE part = $2`,
        [year, names.key(part)],
      );
    }
    await clear(database, names, parts);
  });
  for (const part of parts) {
    await database.run(`ANALYZE ${names.live(part)}`);
  }
}

/** A database, and the names of our tables in it. */
export interface Place {
  readonly database: Database;
  readonly names: Names;
}

/** Starts a load. `done` runs once, when the load has ended either way. */
export async function startLoad(
  { database, names }: Place,
  dataset: Dataset,
  done: () => Promise<void>,
): Promise<Load> {
  const { parts } = dataset;
  for (const part of parts) {
    await database.run(
      `CREATE UNLOGGED TABLE ${names.loading(part)} (LIKE ${names.live(part)})`,
    );
  }
  return {
    async write({ part, records }: Batch) {
      await database.run(insertRecords(names, part), [JSON.stringify(records)]);
    },
    async commit() {
      await publish(database, names, dataset);
      await done();
    },
    async rollback() {
      await clear(database, names, parts);
      await done();
    },
  };
}
