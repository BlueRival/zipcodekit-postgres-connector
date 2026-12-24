// What is in the database, and what is missing there.

import { z } from 'zod';
import { ConnectorError, type Part, PARTS } from 'zipcodekit';
import type { Database } from './database.ts';
import {
  CREATE_EXTENSION,
  CREATE_LEDGER,
  CREATE_SCHEMA,
  recordStep,
  STEPS,
} from './layout.ts';

const foundSchema = z.object({
  schema: z.boolean(),
  extension: z.boolean(),
  ledger: z.boolean(),
});

const FIND = `SELECT
  EXISTS (SELECT FROM pg_namespace WHERE nspname = 'zipcodekit') AS schema,
  EXISTS (SELECT FROM pg_extension WHERE extname = 'postgis') AS extension,
  to_regclass('zipcodekit.parts') IS NOT NULL AS ledger`;

const partSchema = z.object({
  part: z.enum(PARTS),
  layout: z.int().min(1),
  year: z.int().nullable(),
});

export type PartRow = z.output<typeof partSchema>;

interface Found extends z.output<typeof foundSchema> {
  readonly parts: readonly PartRow[];
}

async function look(database: Database): Promise<Found> {
  const found = await database.row(foundSchema, FIND);
  const parts = found.ledger
    ? await database.rows(
        partSchema,
        'SELECT part, layout, year FROM zipcodekit.parts ORDER BY part',
      )
    : [];
  return { ...found, parts };
}

function layoutOf(parts: readonly PartRow[], part: Part): number {
  const layout = parts.find(row => row.part === part)?.layout ?? 0;
  if (layout > STEPS[part].length) {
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
  parts: readonly Part[],
): Promise<readonly string[]> {
  const found = await look(database);
  const steps = parts.flatMap(part => {
    const layout = layoutOf(found.parts, part);
    return STEPS[part]
      .slice(layout)
      .flatMap((step, index) => [
        ...step,
        recordStep(part, layout + index + 1),
      ]);
  });
  return [
    ...(found.schema ? [] : [CREATE_SCHEMA]),
    ...(found.extension ? [] : [CREATE_EXTENSION]),
    ...(found.ledger ? [] : [CREATE_LEDGER]),
    ...steps,
  ];
}

/** The year of the data of each part that has data. */
export async function liveYears(
  database: Database,
): Promise<Readonly<Partial<Record<Part, number>>>> {
  const { parts } = await look(database);
  return Object.fromEntries(
    parts.flatMap(({ part, year }) => (year === null ? [] : [[part, year]])),
  );
}
