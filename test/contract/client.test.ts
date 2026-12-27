// The client against a real PostgreSQL: the tests that the client of every database passes, then what no
// other database has.

import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'vitest';
import { connect } from '../../src/index.ts';
import { clientTests } from '../shared/client-tests.ts';
import { clientTarget } from './client-target.ts';
import { target } from './target.ts';

describe('the shared client tests', () => {
  for (const { name, run } of clientTests(clientTarget)) {
    it(name, run);
  }
});

describe('the client of PostgreSQL', () => {
  beforeEach(async () => {
    await target.reset();
  });

  it('says how to give a user the right to read', async () => {
    const connector = await clientTarget.loader();
    await connector.prepare(['points']);
    await connector.close();
    await assert.rejects(connect({ url: await clientTarget.addUser('none') }), {
      message: /grant/u,
    });
  });

  it('needs an address that has a place for the database', async () => {
    await assert.rejects(connect({ url: 'no address', database: 'maps' }), {
      code: 'not_supported',
    });
  });
});
