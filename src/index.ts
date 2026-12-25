// The connector of zipcodekit for PostgreSQL with PostGIS.

import { z } from 'zod';
import {
  type Connect,
  ConnectorError,
  type Dataset,
  type Load,
  type Part,
  PARTS,
} from 'zipcodekit';
import { type Database, openDatabase } from './database.ts';
import { clear, type Place, startLoad } from './load.ts';
import { namesOf } from './names.ts';
import { liveYears, missingSteps } from './structure.ts';

// One load at a time in a database. PostgreSQL gives the lock back when the connection ends.
const LOCK = "hashtext('zipcodekit')";
const lockSchema = z.object({ taken: z.boolean() });

async function lock(database: Database): Promise<void> {
  const { taken } = await database.row(
    lockSchema,
    `SELECT pg_try_advisory_lock(${LOCK}) AS taken`,
  );
  if (!taken) {
    throw new ConnectorError(
      'busy',
      'Another load into this database is running. Wait until it ends.',
    );
  }
}

async function unlock(database: Database): Promise<void> {
  await database.run(`SELECT pg_advisory_unlock(${LOCK})`);
}

async function prepare(
  { database, names }: Place,
  parts: readonly Part[],
): Promise<void> {
  await database.transaction(async () => {
    await database.run(`SELECT pg_advisory_xact_lock(${LOCK})`);
    for (const step of await missingSteps(database, names, parts)) {
      await database.run(step);
    }
  });
}

async function begin(place: Place, dataset: Dataset): Promise<Load> {
  const { database, names } = place;
  if ((await missingSteps(database, names, dataset.parts)).length > 0) {
    throw new ConnectorError(
      'not_prepared',
      'The tables are missing or too old. Load without --data-only to make them.',
    );
  }
  await lock(database);
  await clear(database, names, PARTS);
  return await startLoad(place, dataset, async () => {
    await unlock(database);
  });
}

export const connect: Connect = async (url, destination = {}) => {
  const names = namesOf(destination);
  const database = await openDatabase(url, destination.database);
  const place: Place = { database, names };
  return {
    parts: PARTS,
    tables: names.tables,
    plan: async parts =>
      (await missingSteps(database, names, parts)).map(step => `${step};`),
    prepare: async parts => {
      await prepare(place, parts);
    },
    live: async () => await liveYears(database, names),
    begin: async dataset => await begin(place, dataset),
    close: async () => {
      await database.close();
    },
  };
};
