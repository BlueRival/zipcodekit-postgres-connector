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
import { clear, startLoad } from './load.ts';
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
  database: Database,
  parts: readonly Part[],
): Promise<void> {
  await database.transaction(async () => {
    await database.run(`SELECT pg_advisory_xact_lock(${LOCK})`);
    for (const step of await missingSteps(database, parts)) {
      await database.run(step);
    }
  });
}

async function begin(database: Database, dataset: Dataset): Promise<Load> {
  if ((await missingSteps(database, dataset.parts)).length > 0) {
    throw new ConnectorError(
      'not_prepared',
      'The tables are missing or too old. Load without --data-only to make them.',
    );
  }
  await lock(database);
  await clear(database, PARTS);
  return await startLoad(database, dataset, async () => {
    await unlock(database);
  });
}

export const connect: Connect = async url => {
  const database = await openDatabase(url);
  return {
    parts: PARTS,
    plan: async parts =>
      (await missingSteps(database, parts)).map(step => `${step};`),
    prepare: async parts => {
      await prepare(database, parts);
    },
    live: async () => await liveYears(database),
    begin: async dataset => await begin(database, dataset),
    close: async () => {
      await database.close();
    },
  };
};
