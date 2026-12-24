// Starts PostgreSQL with PostGIS in a container for the tests, and removes it afterwards.
// ZIPCODEKIT_TEST_URL names a server that is already running: its data is deleted.

import { execFileSync } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';
import { Client } from 'pg';

const IMAGE = 'postgis/postgis:18-3.6';
const PASSWORD = 'zipcodekit';
const TRIES = 120;

const docker = (...args: readonly string[]): string =>
  execFileSync('docker', args, { encoding: 'utf8' }).trim();

async function answers(url: string): Promise<boolean> {
  const client = new Client({ connectionString: url });
  try {
    await client.connect();
    return true;
  } catch {
    return false;
  } finally {
    await client.end();
  }
}

async function waitFor(url: string): Promise<void> {
  for (let attempt = 0; attempt < TRIES; attempt += 1) {
    if (await answers(url)) {
      return;
    }
    await setTimeout(500);
  }
  throw new Error('The database of the tests does not answer.');
}

export default async function setup(): Promise<() => void> {
  if (process.env['ZIPCODEKIT_TEST_URL'] !== undefined) {
    return () => {};
  }
  const id = docker(
    'run',
    '--detach',
    '--rm',
    '--platform=linux/amd64',
    `--env=POSTGRES_PASSWORD=${PASSWORD}`,
    '--publish=127.0.0.1::5432',
    IMAGE,
  );
  const url = `postgres://postgres:${PASSWORD}@${docker('port', id, '5432')}/postgres`;
  await waitFor(url);
  process.env['ZIPCODEKIT_TEST_URL'] = url;
  return () => {
    docker('stop', id);
  };
}
