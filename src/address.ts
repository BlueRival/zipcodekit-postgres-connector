// The address of the database.

import { ClientError } from './shared/index.ts';

const ADDRESS = /^(?<server>\w+:\/\/[^/?]*)(?:\/[^?]*)?(?<options>\?.*)?$/u;

/** postgres://user:password@host/name?options, with another name in it. */
export function withDatabase(url: string, name?: string): string {
  if (name === undefined) {
    return url;
  }
  if (!ADDRESS.test(url)) {
    throw new ClientError(
      'not_supported',
      'The name of a database needs an address that looks like postgres://user:password@host. Name the database in the address instead.',
    );
  }
  return url.replace(ADDRESS, `$<server>/${name}$<options>`);
}
