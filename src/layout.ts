// The tables, and how each version of them came to be. All are in the schema zipcodekit, one
// table for each part of the data, so nothing here touches what others made.
//
// A change of a table is a new step at the end of its list. A step that is out never changes.

import type { Part } from 'zipcodekit';

const AREAS = 'land_m2 bigint NOT NULL, water_m2 bigint NOT NULL';

/** The version of each table is the number of its steps that ran. */
export const STEPS: Readonly<Record<Part, readonly (readonly string[])[]>> = {
  points: [
    [
      `CREATE TABLE zipcodekit.points (zip text PRIMARY KEY, lon double precision NOT NULL, lat double precision NOT NULL, ${AREAS}, point geography(Point, 4326) NOT NULL)`,
      'CREATE INDEX points_point ON zipcodekit.points USING gist (point)',
    ],
  ],
  states: [
    [
      `CREATE TABLE zipcodekit.states (zip text NOT NULL, state text NOT NULL, fips text NOT NULL, name text NOT NULL, ${AREAS}, PRIMARY KEY (zip, state))`,
      'CREATE INDEX states_state ON zipcodekit.states (state, zip)',
    ],
  ],
  counties: [
    [
      `CREATE TABLE zipcodekit.counties (zip text NOT NULL, county text NOT NULL, name text NOT NULL, state text NOT NULL, ${AREAS}, PRIMARY KEY (zip, county))`,
      'CREATE INDEX counties_county ON zipcodekit.counties (county, zip)',
    ],
  ],
  boundaries: [
    [
      'CREATE TABLE zipcodekit.boundaries (zip text PRIMARY KEY, boundary geometry(MultiPolygon, 4326) NOT NULL)',
      'CREATE INDEX boundaries_boundary ON zipcodekit.boundaries USING gist (boundary)',
    ],
  ],
};

export const CREATE_SCHEMA = 'CREATE SCHEMA zipcodekit';
export const CREATE_EXTENSION = 'CREATE EXTENSION postgis';

/** What the connector remembers: the version of each table, and the year of its data. */
export const CREATE_LEDGER =
  'CREATE TABLE zipcodekit.parts (part text PRIMARY KEY, layout integer NOT NULL, year integer)';

export const recordStep = (part: Part, layout: number): string =>
  `INSERT INTO zipcodekit.parts (part, layout) VALUES ('${part}', ${String(layout)}) ON CONFLICT (part) DO UPDATE SET layout = EXCLUDED.layout`;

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
    columns: ['zip', 'lon', 'lat', ...AREA_COLUMNS, 'point'],
    record: `zip text, lon double precision, lat double precision, ${AREA_FIELDS}`,
    values:
      'r.zip, r.lon, r.lat, r."landM2", r."waterM2", ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326)::geography',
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
