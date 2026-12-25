// What is in the database, and what is missing there.

import { z } from 'zod';
import { ConnectorError, type Part, PARTS } from 'zipcodekit';
import type { Database } from './database.ts';
import {
  CREATE_EXTENSION,
  createLedger,
  createSchema,
  recordStep,
  stepsOf,
} from './layout.ts';
import type { Names } from './names.ts';

const foundSchema = z.object({
  schema: z.boolean(),
  extension: z.boolean(),
  ledger: z.boolean(),
});

const findIn = ({ schemaName, ledger }: Names): string => `SELECT
  EXISTS (SELECT FROM pg_namespace WHERE nspname = '${schemaName}') AS schema,
  EXISTS (SELECT FROM pg_extension WHERE extname = 'postgis') AS extension,
  to_regclass('${ledger}') IS NOT NULL AS ledger`;

const rowSchema = z.object({
  part: z.string(),
  layout: z.int().min(1),
  year: z.int().nullable(),
});

interface PartRow extends Omit<z.output<typeof rowSchema>, 'part'> {
  readonly part: Part;
}

interface Found extends z.output<typeof foundSchema> {
  readonly parts: readonly PartRow[];
}

async function look(database: Database, names: Names): Promise<Found> {
  const found = await database.row(foundSchema, findIn(names));
  const rows = found.ledger
    ? await database.rows(
        rowSchema,
        `SELECT part, layout, year FROM ${names.ledger}`,
      )
    : [];
  // The ledger also has the tables that the person has under other names.
  const parts = PARTS.flatMap(part => {
    const row = rows.find(one => one.part === names.key(part));
    return row === undefined ? [] : [{ ...row, part }];
  });
  return { ...found, parts };
}

function layoutOf(
  parts: readonly PartRow[],
  part: Part,
  newest: number,
): number {
  const layout = parts.find(row => row.part === part)?.layout ?? 0;
  if (layout > newest) {
    throw new ConnectorError(
      'newer_layout',
      'A newer version of @zipcodekit/postgres made these tables. Update @zipcodekit/postgres.',
    );
  }
  return layout;
}

/** The statements that are left to run before these parts can be loaded. */
export async function missingSteps(
  database: Database,
  names: Names,
  parts: readonly Part[],
): Promise<readonly string[]> {
  const found = await look(database, names);
  const all = stepsOf(names);
  const steps = parts.flatMap(part => {
    const layout = layoutOf(found.parts, part, all[part].length);
    return all[part]
      .slice(layout)
      .flatMap((step, index) => [
        ...step,
        recordStep(names, part, layout + index + 1),
      ]);
  });
  return [
    ...(found.schema ? [] : [createSchema(names)]),
    ...(found.extension ? [] : [CREATE_EXTENSION]),
    ...(found.ledger ? [] : [createLedger(names)]),
    ...steps,
  ];
}

/** The year of the data of each part that has data. */
export async function liveYears(
  database: Database,
  names: Names,
): Promise<Readonly<Partial<Record<Part, number>>>> {
  const { parts } = await look(database, names);
  return Object.fromEntries(
    parts.flatMap(({ part, year }) => (year === null ? [] : [[part, year]])),
  );
}
