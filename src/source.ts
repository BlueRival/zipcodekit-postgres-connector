// What the shared client asks of PostgreSQL. A pool answers many questions at once.

import { Pool } from 'pg';
import { z } from 'zod';
import { withDatabase } from './address.ts';
import { readLedger, type Rows } from './ledger.ts';
import { type Names, namesOf } from './names.ts';
import {
  ClientError,
  type ClientErrorCode,
  type ClientOptions,
  multiPolygonSchema,
  type Part,
  type Source,
  zipCountySchema,
  zipPointSchema,
  zipStateSchema,
} from './shared/index.ts';

type Value = string | number | readonly string[];

type Ask = <Row extends z.ZodType>(
  row: Row,
  sql: string,
  values?: readonly Value[],
) => Promise<readonly z.output<Row>[]>;

const UNREACHABLE = [
  'unreachable',
  'No PostgreSQL server answers at the address.',
] as const;
const DENIED = [
  'denied',
  'PostgreSQL refuses the user, the password or the database.',
] as const;

// By SQLSTATE, or by the error code of the network.
const MEANINGS: Readonly<Record<string, readonly [ClientErrorCode, string]>> = {
  ECONNREFUSED: UNREACHABLE,
  ECONNRESET: UNREACHABLE,
  EHOSTUNREACH: UNREACHABLE,
  ENOTFOUND: UNREACHABLE,
  ETIMEDOUT: UNREACHABLE,
  '28P01': DENIED,
  '28000': DENIED,
  '3D000': DENIED,
  '42501': [
    'denied',
    'The user of the database may not read the tables. Its owner can grant USAGE on their schema and SELECT on them.',
  ],
};

// An error without a code has a meaning of its own.
const codeSchema = z.object({ code: z.string().catch('') });

function explain(error: Error): Error {
  const meaning = MEANINGS[codeSchema.parse(error).code];
  return meaning === undefined ? error : new ClientError(...meaning, error);
}

const askOn =
  (pool: Readonly<Pick<Pool, 'query'>>): Ask =>
  async (row, sql, values = []) => {
    const result = await pool.query(sql, values).catch((caught: Error) => {
      throw explain(caught);
    });
    return z.array(row).parse(result.rows);
  };

// The layouts of the tables that the statements below read.
const NEEDS: Readonly<Record<Part, number>> = {
  points: 2,
  states: 1,
  counties: 1,
  boundaries: 1,
};

const METERS = 1000;
// PostGIS measures on a ball with nearly the radius of the client. This is more than the
// difference, and the client drops what is too far.
const MARGIN = 1.001;

const AREAS = 'land_m2::float8 AS "landM2", water_m2::float8 AS "waterM2"';
const POINT = `SELECT zip, lon, lat, ${AREAS}, tags FROM`;

const zipSchema = z.object({ zip: z.string() });

async function zipsOf(
  rows: Promise<readonly z.output<typeof zipSchema>[]>,
): Promise<readonly string[]> {
  return (await rows).map(({ zip }) => zip);
}

type Reads = Omit<Source, 'needs' | 'loaded' | 'close'>;

const pointReads = (
  ask: Ask,
  { live }: Names,
): Pick<Reads, 'points' | 'pointsNear'> => ({
  points: async zips =>
    await ask(
      zipPointSchema,
      `${POINT} ${live('points')} WHERE zip = ANY($1::text[])`,
      [zips],
    ),
  pointsNear: async ({ lon, lat }, kilometers) =>
    await ask(
      zipPointSchema,
      `${POINT} ${live('points')} WHERE ST_DWithin(point, ST_MakePoint($1, $2)::geography, $3, false)`,
      [lon, lat, kilometers * METERS * MARGIN],
    ),
});

const regionReads = (
  ask: Ask,
  { live }: Names,
): Pick<Reads, 'states' | 'inState' | 'counties' | 'inCounty'> => ({
  states: async zip =>
    await ask(
      zipStateSchema,
      `SELECT state, fips, name, ${AREAS} FROM ${live('states')} WHERE zip = $1`,
      [zip],
    ),
  inState: async state =>
    await zipsOf(
      ask(zipSchema, `SELECT zip FROM ${live('states')} WHERE state = $1`, [
        state,
      ]),
    ),
  counties: async zip =>
    await ask(
      zipCountySchema,
      `SELECT county, name, state, ${AREAS} FROM ${live('counties')} WHERE zip = $1`,
      [zip],
    ),
  inCounty: async county =>
    await zipsOf(
      ask(zipSchema, `SELECT zip FROM ${live('counties')} WHERE county = $1`, [
        county,
      ]),
    ),
});

const boundaryReads = (
  ask: Ask,
  { live }: Names,
): Pick<Reads, 'containing' | 'boundary'> => ({
  containing: async ({ lon, lat }) =>
    await zipsOf(
      ask(
        zipSchema,
        `SELECT zip FROM ${live('boundaries')} WHERE ST_Covers(boundary, ST_SetSRID(ST_MakePoint($1, $2), 4326))`,
        [lon, lat],
      ),
    ),
  async boundary(zip) {
    const [found] = await ask(
      z.object({ boundary: multiPolygonSchema }),
      // Every digit of a coordinate, where PostGIS would round to 9.
      `SELECT ST_AsGeoJSON(boundary, 15)::json AS boundary FROM ${live('boundaries')} WHERE zip = $1`,
      [zip],
    );
    return found?.boundary;
  },
});

const isThereSchema = z.object({ ledger: z.boolean() });

async function loadedIn(
  rows: Rows,
  names: Names,
): ReturnType<Source['loaded']> {
  const found = await rows(
    isThereSchema,
    `SELECT to_regclass('${names.ledger}') IS NOT NULL AS ledger`,
  );
  const parts = found.some(({ ledger }) => ledger)
    ? await readLedger(rows, names)
    : [];
  return Object.fromEntries(
    parts.flatMap(({ part, layout, year }) =>
      year === null ? [] : [[part, { layout, year }]],
    ),
  );
}

/** Opens a pool. It connects at the first question. */
export function openSource({ url, database, ...rest }: ClientOptions): Source {
  const names = namesOf(rest);
  const pool = new Pool({ connectionString: withDatabase(url, database) });
  // A connection that breaks while nobody uses it. The pool makes a new one.
  pool.on('error', () => {});
  const ask = askOn(pool);
  return {
    needs: NEEDS,
    loaded: async () => await loadedIn(ask, names),
    ...pointReads(ask, names),
    ...regionReads(ask, names),
    ...boundaryReads(ask, names),
    close: async () => {
      await pool.end();
    },
  };
}
