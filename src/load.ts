// One load. Records go into tables of their own first. The commit brings the live tables in
// line with them in one transaction, row by row: a table is never replaced, so views and
// foreign keys that point at it stay as they are.

import type { Batch, Dataset, Load, Part } from 'zipcodekit';
import type { Database } from './database.ts';
import { SHAPES } from './layout.ts';

const live = (part: Part): string => `zipcodekit.${part}`;
const loading = (part: Part): string => `zipcodekit.loading_${part}`;

const insertRecords = (part: Part): string => {
  const { columns, values, record } = SHAPES[part];
  return `INSERT INTO ${loading(part)} (${columns.join(', ')}) SELECT ${values} FROM json_to_recordset($1::json) AS r(${record})`;
};

const deleteGone = (part: Part): string => {
  const same = SHAPES[part].key
    .map(column => `n.${column} = o.${column}`)
    .join(' AND ');
  return `DELETE FROM ${live(part)} AS o WHERE NOT EXISTS (SELECT FROM ${loading(part)} AS n WHERE ${same})`;
};

// A row that did not change is not written again.
const upsert = (part: Part): string => {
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
  parts: readonly Part[],
): Promise<void> {
  for (const part of parts) {
    await database.run(`DROP TABLE IF EXISTS ${loading(part)}`);
  }
}

async function publish(
  database: Database,
  { year, parts }: Dataset,
): Promise<void> {
  await database.transaction(async () => {
    for (const part of parts) {
      await database.run(deleteGone(part));
      await database.run(upsert(part));
      await database.run(
        'UPDATE zipcodekit.parts SET year = $1 WHERE part = $2',
        [year, part],
      );
    }
    await clear(database, parts);
  });
  for (const part of parts) {
    await database.run(`ANALYZE ${live(part)}`);
  }
}

/** Starts a load. `done` runs once, when the load has ended either way. */
export async function startLoad(
  database: Database,
  dataset: Dataset,
  done: () => Promise<void>,
): Promise<Load> {
  const { parts } = dataset;
  for (const part of parts) {
    await database.run(
      `CREATE UNLOGGED TABLE ${loading(part)} (LIKE ${live(part)})`,
    );
  }
  return {
    async write({ part, records }: Batch) {
      await database.run(insertRecords(part), [JSON.stringify(records)]);
    },
    async commit() {
      await publish(database, dataset);
      await done();
    },
    async rollback() {
      await clear(database, parts);
      await done();
    },
  };
}
