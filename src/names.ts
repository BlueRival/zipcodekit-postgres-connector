// The names of everything the connector makes in the database, from what the person chose.

import type { Destination, Part } from 'zipcodekit';

const OWN_SCHEMA = 'zipcodekit';

/** Names that are ready for a statement, unless it says otherwise. */
export interface Names {
  /** Where a person finds each part, as plain text. */
  readonly tables: Readonly<Record<Part, string>>;
  /** The schema, as plain text. */
  readonly schemaName: string;
  readonly schema: string;
  readonly ledger: string;
  /** What the ledger calls the table of a part, as plain text. */
  readonly key: (part: Part) => string;
  readonly live: (part: Part) => string;
  /** The table that a load fills. */
  readonly loading: (part: Part) => string;
  /** The name of an index of the table of a part. */
  readonly index: (part: Part, column: string) => string;
}

const quote = (name: string): string => `"${name}"`;

/** In a schema of its own the names are short. In one of the person they say whose they are. */
export function namesOf({
  schema = OWN_SCHEMA,
  tables: chosen = {},
}: Destination): Names {
  const prefix = schema === OWN_SCHEMA ? '' : 'zipcodekit_';
  const table = (part: Part): string => chosen[part] ?? `${prefix}${part}`;
  const inSchema = (name: string): string => `${quote(schema)}.${quote(name)}`;
  return {
    tables: {
      points: `${schema}.${table('points')}`,
      states: `${schema}.${table('states')}`,
      counties: `${schema}.${table('counties')}`,
      boundaries: `${schema}.${table('boundaries')}`,
    },
    schemaName: schema,
    schema: quote(schema),
    ledger: inSchema(`${prefix}parts`),
    key: part =>
      chosen[part] === undefined ? part : `${part}=${chosen[part]}`,
    live: part => inSchema(table(part)),
    // A person cannot choose a name that starts like this, so it is never the table of anyone.
    loading: part => inSchema(`zipcodekit_loading_${part}`),
    index: (part, column) => quote(`${table(part)}_${column}`),
  };
}
