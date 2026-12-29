// The tables, and how each version of them came to be.
//
// A change of a table is a new step at the end of its list. A step that is out never changes.

import type { Part } from 'zipcodekit';
import type { Names } from './names.ts';

const AREAS = 'land_m2 bigint NOT NULL, water_m2 bigint NOT NULL';

type Steps = readonly (readonly string[])[];

const pointSteps = ({ live, index }: Names): Steps => [
  [
    `CREATE TABLE ${live('points')} (zip text PRIMARY KEY, lon double precision NOT NULL, lat double precision NOT NULL, ${AREAS}, point geography(Point, 4326) NOT NULL)`,
    `CREATE INDEX ${index('points', 'point')} ON ${live('points')} USING gist (point)`,
  ],
  [
    `ALTER TABLE ${live('points')} ADD COLUMN tags text[] NOT NULL DEFAULT '{}'`,
  ],
];

/** The steps of each table. The version of a table is the number of its steps that ran. */
export const stepsOf = (names: Names): Readonly<Record<Part, Steps>> => {
  const { live, index } = names;
  return {
    points: pointSteps(names),
    states: [
      [
        `CREATE TABLE ${live('states')} (zip text NOT NULL, state text NOT NULL, fips text NOT NULL, name text NOT NULL, ${AREAS}, PRIMARY KEY (zip, state))`,
        `CREATE INDEX ${index('states', 'state')} ON ${live('states')} (state, zip)`,
      ],
    ],
    counties: [
      [
        `CREATE TABLE ${live('counties')} (zip text NOT NULL, county text NOT NULL, name text NOT NULL, state text NOT NULL, ${AREAS}, PRIMARY KEY (zip, county))`,
        `CREATE INDEX ${index('counties', 'county')} ON ${live('counties')} (county, zip)`,
      ],
    ],
    boundaries: [
      [
        `CREATE TABLE ${live('boundaries')} (zip text PRIMARY KEY, boundary geometry(MultiPolygon, 4326) NOT NULL)`,
        `CREATE INDEX ${index('boundaries', 'boundary')} ON ${live('boundaries')} USING gist (boundary)`,
      ],
    ],
  };
};

export const createSchema = ({ schema }: Names): string =>
  `CREATE SCHEMA ${schema}`;
export const CREATE_EXTENSION = 'CREATE EXTENSION postgis';

/** What the connector remembers: the version of each table, and the year of its data. */
export const createLedger = ({ ledger }: Names): string =>
  `CREATE TABLE ${ledger} (part text PRIMARY KEY, layout integer NOT NULL, year integer)`;

export const recordStep = (
  { ledger, key }: Names,
  part: Part,
  layout: number,
): string =>
  `INSERT INTO ${ledger} (part, layout) VALUES ('${key(part)}', ${String(layout)}) ON CONFLICT (part) DO UPDATE SET layout = EXCLUDED.layout`;

/** How the records of a part, as JSON, become rows, and which columns make a row unique. */
interface Shape {
  readonly key: readonly string[];
  readonly columns: readonly string[];
  /** The types of the fields of a record. */
  readonly record: string;
  /** The value of each column, from a record r. */
  readonly values: string;
}

const AREA_FIELDS = '"landM2" bigint, "waterM2" bigint';
const AREA_COLUMNS = ['land_m2', 'water_m2'];

export const SHAPES: Readonly<Record<Part, Shape>> = {
  points: {
    key: ['zip'],
    columns: ['zip', 'lon', 'lat', ...AREA_COLUMNS, 'tags', 'point'],
    record: `zip text, lon double precision, lat double precision, ${AREA_FIELDS}, tags text[]`,
    values:
      'r.zip, r.lon, r.lat, r."landM2", r."waterM2", r.tags, ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326)::geography',
  },
  states: {
    key: ['zip', 'state'],
    columns: ['zip', 'state', 'fips', 'name', ...AREA_COLUMNS],
    record: `zip text, state text, fips text, name text, ${AREA_FIELDS}`,
    values: 'r.zip, r.state, r.fips, r.name, r."landM2", r."waterM2"',
  },
  counties: {
    key: ['zip', 'county'],
    columns: ['zip', 'county', 'name', 'state', ...AREA_COLUMNS],
    record: `zip text, county text, name text, state text, ${AREA_FIELDS}`,
    values: 'r.zip, r.county, r.name, r.state, r."landM2", r."waterM2"',
  },
  boundaries: {
    key: ['zip'],
    columns: ['zip', 'boundary'],
    record: 'zip text, geometry json',
    values: 'r.zip, ST_SetSRID(ST_GeomFromGeoJSON(r.geometry), 4326)',
  },
};
