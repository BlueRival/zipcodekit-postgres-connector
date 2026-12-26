// What the connector remembers in the database: the layout of each table, and the year of its
// data. The loader and the client both read it.

import { z } from 'zod';
import type { Names } from './names.ts';
import { type Part, PARTS } from './shared/index.ts';

const rowSchema = z.object({
  part: z.string(),
  layout: z.int().min(1),
  year: z.int().nullable(),
});

export interface PartRow {
  readonly part: Part;
  readonly layout: number;
  /** Null until a load has filled the table. */
  readonly year: number | null;
}

/** Runs a statement, and gives its rows. */
export type Rows = <Row extends z.ZodType>(
  row: Row,
  sql: string,
) => Promise<readonly z.output<Row>[]>;

/** The parts for these names. The ledger also has the tables of other names. */
export async function readLedger(
  rows: Rows,
  names: Names,
): Promise<readonly PartRow[]> {
  const found = await rows(
    rowSchema,
    `SELECT part, layout, year FROM ${names.ledger}`,
  );
  return PARTS.flatMap(part => {
    const row = found.find(one => one.part === names.key(part));
    return row === undefined ? [] : [{ ...row, part }];
  });
}
