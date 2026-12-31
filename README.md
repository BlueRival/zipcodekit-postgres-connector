# @zipcodekit/postgres

<img src="https://bluerival.com/oss/zipcodekit/_assets/_mascot/icon_center_300.png" alt="The zipcodekit homing pigeon" width="180" align="right">

[![Release](https://github.com/BlueRival/zipcodekit-postgres-connector/actions/workflows/release.yml/badge.svg)](https://github.com/BlueRival/zipcodekit-postgres-connector/actions/workflows/release.yml)
[![codecov](https://codecov.io/gh/BlueRival/zipcodekit-postgres-connector/branch/main/graph/badge.svg)](https://codecov.io/gh/BlueRival/zipcodekit-postgres-connector)
[![Quality Gate Status](https://sonarqube.us/api/project_badges/measure?project=BlueRival_zipcodekit-postgres-connector&metric=alert_status)](https://sonarqube.us/summary/new_code?id=BlueRival_zipcodekit-postgres-connector)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/BlueRival/zipcodekit-postgres-connector/badge)](https://scorecard.dev/viewer/?uri=github.com/BlueRival/zipcodekit-postgres-connector)
[![Socket Badge](https://badge.socket.dev/npm/package/@zipcodekit/postgres)](https://badge.socket.dev/npm/package/@zipcodekit/postgres)

**Zipcode Kit loads US ZIP codes into PostgreSQL and keeps the old data live until the new data is ready.**

[Documentation](https://bluerival.com/oss/zipcodekit/databases#postgres) &middot; [Change log](https://github.com/BlueRival/zipcodekit-postgres-connector/blob/main/CHANGELOG.md)

With [Zipcode Kit](https://github.com/BlueRival/zipcodekit) and PostGIS, your app can look up a ZIP code,
list every ZIP code in a state or find the ZIP codes nearest a point.

If you're new to ZIP codes, read [how US ZIP codes work](https://bluerival.com/oss/zipcodekit/zip-codes).

- **App client.** You can look up ZIP codes in your Node.js app without writing queries.
- **Locations.** You get the longitude and latitude of each ZIP code.
- **Counties.** A ZIP code can cover several counties. Of the 41,202 ZIP codes, 33 have no county record.
- **Boundaries.** You can load the shapes of the ZIP code areas to find which one contains a point.
- **Updates.** Your views and foreign keys keep working after a load.

<br clear="right">

## Install

```sh
npm install zipcodekit @zipcodekit/postgres
```

You need Node.js 22 or newer and PostgreSQL with PostGIS.

Install both `zipcodekit` and `@zipcodekit/postgres` on the machine that loads the data. A machine that
only runs your app needs `@zipcodekit/postgres`. The package comes with the PostgreSQL driver, the
library it uses to talk to the database.

All Zipcode Kit packages in a release share the first two version numbers, such as `0.5`. Use packages
with matching first two numbers on the machine that loads the data. Your app can use an older database
package if its first version number matches the package that loaded the data.

If your data was loaded with a version older than `0.5`, such as `0.4`, a `0.5` app can't look up points.
Calls to `find()`, `near()` and `distance()` fail with a `ClientError` whose `code` is `older_layout`.
Load the data again with `0.5` before you update your app to `0.5`.

## Quick start

```sh
ZIPCODEKIT_URL='postgres://user:password@localhost:5432/mydatabase' npx zipcodekit load --to postgres
# Loads a point for each ZIP code, plus state and county records where available.
```

Load the boundaries to find which ZIP code areas contain a place or to get the shape of a ZIP code.
The boundaries are a 326 MB download.

```sh
export ZIPCODEKIT_URL='postgres://user:password@localhost:5432/mydatabase'
npx zipcodekit load --to postgres --include points,states,counties,boundaries
```

To see what Zipcode Kit would run to make or update the tables, set `ZIPCODEKIT_URL` and run
`npx zipcodekit plan --to postgres`. The `plan` command changes nothing.

## Look up ZIP codes in your app

`connect()` gives your Node.js app a client that looks up ZIP codes for you.
The database user your app connects as only needs permission to read the ZIP code data.

```ts
import { connect } from '@zipcodekit/postgres';

const url = 'postgres://user:password@localhost:5432/mydatabase';
const zips = await connect({ url });

try {
  console.log(await zips.find('80203'));
  // {
  //   zip: '80203',
  //   lon: -104.982764,
  //   lat: 39.731419,
  //   landM2: 2830222,
  //   waterM2: 0,
  //   tags: ['standard'],
  // }

  const counties = await zips.counties('80203');
  console.log(counties.map(({ name, state }) => `${name}, ${state}`));
  // ['Denver County, CO']
} finally {
  await zips.close();
}
```

Open one client when your app starts. It keeps its database connections open and can answer many
calls at once. Call `close()` when your app stops.

Pass a ZIP code as a string. Pass a `place` as `{ lon, lat }`, with longitude and latitude in degrees.

| Method                    | What it returns                                                                   | Part it needs |
| ------------------------- | --------------------------------------------------------------------------------- | ------------- |
| `find(zip)`               | The ZIP code, its point, its land and water sizes in square meters, and its tags. | `points`      |
| `near(place, kilometers)` | ZIP codes with points within that distance, nearest first, with tags.             | `points`      |
| `distance(from, to)`      | The distance in kilometers between the points of two ZIP codes.                   | `points`      |
| `states(zip)`             | States the ZIP code is in, with the most ZIP code land first.                     | `states`      |
| `inState(state)`          | ZIP codes in a state, in ZIP code order. Pass the state's two letters.            | `states`      |
| `counties(zip)`           | Counties the ZIP code is in, with the most ZIP code land first.                   | `counties`    |
| `inCounty(county)`        | ZIP codes in a county, in ZIP code order. Pass the county's five digits.          | `counties`    |
| `containing(place)`       | ZIP codes whose areas contain the place, in ZIP code order.                       | `boundaries`  |
| `boundary(zip)`           | The ZIP code's GeoJSON shape, or `undefined` if it has no area.                   | `boundaries`  |
| `loaded()`                | The parts in the database and the year of each.                                   | None          |
| `close()`                 | No value. It closes the database connections.                                     | None          |

A ZIP code without an area still has a point. It often shares that point with other ZIP codes in the same
city. Its land and water sizes are both 0. The results from `near()` can include ZIP codes without an area.
Keep only results with `landM2 > 0` to get ZIP codes with land area.

GeoJSON is a format for geographic data. A place on the line between two ZIP code areas can be in both.
If a ZIP code you ask for is missing from the data, `find()`, `distance()` and `boundary()` return
`undefined`. Methods that return lists can return an empty list.

The default load includes `points`, `states` and `counties`. Load `boundaries` to use `containing()` or
`boundary()`. If a call needs a part you haven't loaded, the call fails with a `ClientError` whose
`code` is `not_loaded`. The error message gives you the command to load that part. After the load,
call the method again on the same client. Your app can keep running.

If you chose a database name with `--database`, pass it as `database` to `connect()`. If you named
a schema, a group of tables, with `--schema`, pass that name as `schema`. Pass the names from
`--tables` in a `tables` object, such as `tables: { points: 'zip_points' }`.

The `postgres`, `mysql`, `mariadb`, `mongodb`, `elasticsearch` and `opensearch` packages have the same
client and give the same answers. To change databases, change the package name in your import and
the address you pass to `connect()`. For a place very close to a boundary, `containing()` can
give a different answer because databases draw the GPS line between two corners differently. The
difference comes from how each database calculates GPS boundaries, not from a difference in
Zipcode Kit's code.

## Tables

By default, Zipcode Kit creates the tables below in the `zipcodekit` schema of the database named in
`ZIPCODEKIT_URL`. The tables need the PostGIS extension.

Areas are in square meters.

Each point has a `tags` list that says what kind of ZIP code it is. The data uses `standard` and `po-box`.
No ZIP code in the data has a `single-organization` or `military` tag. A ZIP code with the `military` tag
also has an `apo`, `fpo` or `dpo` tag. A ZIP code whose kind is unknown is `standard` by default. Data that
`zipcodekit` 0.5.3 or older loaded has an empty list there.

| Table        | One row for                                   | Columns                                                                   |
| ------------ | --------------------------------------------- | ------------------------------------------------------------------------- |
| `points`     | each ZIP code, with or without an area        | `zip`, `lon`, `lat`, `land_m2`, `water_m2`, `tags`, `point` (`geography`) |
| `states`     | each ZIP in each of its states                | `zip`, `state` (`CO`), `fips` (`08`), `name`, `land_m2`, `water_m2`       |
| `counties`   | each ZIP code in each of its counties         | `zip`, `county` (`08059`), `name`, `state` (`CO`), `land_m2`, `water_m2`  |
| `boundaries` | each ZIP code with an area (33,791 of 41,202) | `zip`, `boundary` (`geometry`, SRID 4326)                                 |
| `parts`      | each table above                              | `part`, `layout`, `year`: what the connector remembers                    |

Your app keeps reading the old data until the new data is complete. Then the connector updates the rows
in all the tables in one transaction. The tables stay in place, so your views and foreign keys keep working.

Zipcode Kit refuses a second load while one is running.

## Choose where the data goes

Both `load` and `plan` let you choose the database, schema and table names. Use `--database` to override
the database name in `ZIPCODEKIT_URL`. The database must already exist.

Suppose you want the ZIP codes in the `geo` schema of your `maps` database. With `--schema geo`,
Zipcode Kit creates the schema if needed. It names the points table `geo.zipcodekit_points` to avoid a
conflict with an existing `geo.points` table. Use `--tables` to call it `geo.zip_points` instead.

```sh
npx zipcodekit load --to postgres --database maps --schema geo \
  --tables points=zip_points,states=zip_states
```

The command loads the states into `geo.zip_states`. Each part you leave out of `--tables` keeps its
default name for the schema. Here, the counties go into `geo.zipcodekit_counties`.

Separate the `part=name` pairs in `--tables` with commas. If you use `--include`, every part you name in
`--tables` must also appear in `--include`.

Database, schema and table names can contain letters, digits, underscores and hyphens. Start each name
with a letter or an underscore. Table names you choose can have up to 48 characters and can't start
with `zipcodekit`.

Zipcode Kit keeps a record of what's loaded in the same schema as your data. It also fills temporary
tables there and removes them when the load finishes.

If a table already exists and Zipcode Kit didn't create it for that part, the command stops and leaves
the table alone.

Use the same options for each update. New names give you a second set of tables in the same database.
Zipcode Kit never deletes the tables under the old names.

## Queries

For ZIP code lookups in a Node.js app, use `connect()`. Use queries to combine ZIP code data with
your own tables or to use it in an app written in a language other than JavaScript or TypeScript.

The queries below use the default names. Run them in the database you chose, using your schema and table
names. For example, replace `zipcodekit.points` with `geo.zip_points`.

Put double quotes around any name that contains a hyphen or a capital letter, as in `geo."Zip-Points"`.

We run all four queries against a real PostgreSQL database in the connector's tests.

Look up the longitude and latitude of a ZIP code. `$1` is the ZIP code.

```sql
SELECT lon, lat, tags FROM zipcodekit.points WHERE zip = $1
```

List every ZIP code in a state. `$1` is the state abbreviation, such as `CO`.

```sql
SELECT zip FROM zipcodekit.states WHERE state = $1 ORDER BY zip
```

Find ZIP codes near a point, nearest first. `$1` is the longitude, `$2` is the latitude and `$3` is the
distance in meters.

```sql
SELECT zip
FROM zipcodekit.points
WHERE ST_DWithin(point, ST_MakePoint($1, $2)::geography, $3)
ORDER BY point <-> ST_MakePoint($1, $2)::geography
```

Find the ZIP code that contains a point. `$1` is the longitude and `$2` is the latitude.
This query needs the boundaries.

```sql
SELECT zip
FROM zipcodekit.boundaries
WHERE ST_Covers(boundary, ST_SetSRID(ST_MakePoint($1, $2), 4326))
```

## Versions and Support

| Version | Branch | What to expect                                      |
| ------- | ------ | --------------------------------------------------- |
| `0.x`   | `main` | A minor release may change how you use Zipcode Kit. |

## Contribute

[CONTRIBUTING.md](https://github.com/BlueRival/zipcodekit-postgres-connector/blob/main/CONTRIBUTING.md) covers how to build and test the PostgreSQL connector, how to open a pull request,
who may merge it and how we release a change.

## Security

Report a vulnerability privately as described in [SECURITY.md](https://github.com/BlueRival/zipcodekit-postgres-connector/blob/main/SECURITY.md).

## License

Apache License 2.0. If you need a different license, write to oss@bluerival.com and we will discuss the details.

See [LICENSE](https://github.com/BlueRival/zipcodekit-postgres-connector/blob/main/LICENSE) and [NOTICE](https://github.com/BlueRival/zipcodekit-postgres-connector/blob/main/NOTICE). Versions up to 0.4.4 keep the MIT license they were released under.
