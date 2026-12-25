# @zipcodekit/postgres

<img src="https://bluerival.com/oss/zipcodekit/_assets/_mascot/icon_center_300.png" alt="The zipcodekit homing pigeon" width="180" align="right">

[![Release](https://github.com/BlueRival/zipcodekit-postgres-connector/actions/workflows/release.yml/badge.svg)](https://github.com/BlueRival/zipcodekit-postgres-connector/actions/workflows/release.yml)
[![codecov](https://codecov.io/gh/BlueRival/zipcodekit-postgres-connector/branch/main/graph/badge.svg)](https://codecov.io/gh/BlueRival/zipcodekit-postgres-connector)
[![Quality Gate Status](https://sonarqube.us/api/project_badges/measure?project=BlueRival_zipcodekit-postgres-connector&metric=alert_status)](https://sonarqube.us/summary/new_code?id=BlueRival_zipcodekit-postgres-connector)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/BlueRival/zipcodekit-postgres-connector/badge)](https://scorecard.dev/viewer/?uri=github.com/BlueRival/zipcodekit-postgres-connector)
[![Socket Badge](https://badge.socket.dev/npm/package/@zipcodekit/postgres)](https://badge.socket.dev/npm/package/@zipcodekit/postgres)

**Zipcode Kit loads US ZIP codes into PostgreSQL and keeps the old data live until the new data is ready.**

[Documentation](https://bluerival.com/oss/zipcodekit/postgres) &middot; [Change log](https://github.com/BlueRival/zipcodekit-postgres-connector/blob/main/CHANGELOG.md)

With [Zipcode Kit](https://github.com/BlueRival/zipcodekit) and PostGIS, your app can look up a ZIP code,
list every ZIP code in a state or find the ZIP codes nearest a point.

- **Locations.** You get the longitude and latitude of each ZIP code.
- **Counties.** You get every county each ZIP code covers.
- **Boundaries.** You can load the shapes of the ZIP code areas to find which one contains a point.
- **Updates.** Your views and foreign keys keep working after a load.

<br clear="right">

## Install

```sh
npm install zipcodekit @zipcodekit/postgres
```

You need Node.js 22 or newer and PostgreSQL with PostGIS.

The connector comes with the PostgreSQL driver, `pg`. The connector has no command of its own.
The `zipcodekit` command loads it when you use `--to postgres`.

The first two numbers of the connector's version must match those of `zipcodekit`. For example, use
`@zipcodekit/postgres` `0.1.x` with `zipcodekit` `0.1.x`.

## Quick start

```sh
ZIPCODEKIT_URL='postgres://user:password@localhost:5432/mydatabase' npx zipcodekit load --to postgres
# You now have the location of each ZIP code and the states and counties it covers.
```

The default load gives you everything you need for the first three queries below. To find which ZIP code
contains a point, you also need the boundaries. They're a 326 MB download.

```sh
export ZIPCODEKIT_URL='postgres://user:password@localhost:5432/mydatabase'
npx zipcodekit load --to postgres --include points,states,counties,boundaries
```

To see what Zipcode Kit would run to make or update the tables, set `ZIPCODEKIT_URL` and run
`npx zipcodekit plan --to postgres`. The `plan` command changes nothing.

## Tables

The connector creates the `zipcodekit` schema and puts all its tables there. If your database doesn't have
the PostGIS extension, the connector can't create the tables.

Areas are in square meters.

| Table        | One row for                      | Columns                                                                  |
| ------------ | -------------------------------- | ------------------------------------------------------------------------ |
| `points`     | each ZIP                         | `zip`, `lon`, `lat`, `land_m2`, `water_m2`, `point` (`geography`)        |
| `states`     | each ZIP in each of its states   | `zip`, `state` (`CO`), `fips` (`08`), `name`, `land_m2`, `water_m2`      |
| `counties`   | each ZIP in each of its counties | `zip`, `county` (`08059`), `name`, `state` (`CO`), `land_m2`, `water_m2` |
| `boundaries` | each ZIP                         | `zip`, `boundary` (`geometry`, SRID 4326)                                |
| `parts`      | each table above                 | `part`, `layout`, `year`: what the connector remembers                   |

Your app keeps reading the old data until the new data is complete. Then the connector updates the rows
in all the tables in one transaction. The tables stay in place, so your views and foreign keys keep working.

Zipcode Kit refuses a second load while one is running.

## Queries

We run all four queries against a real PostgreSQL database in the connector's tests.

Look up the longitude and latitude of a ZIP code. `$1` is the ZIP code.

```sql
SELECT lon, lat FROM zipcodekit.points WHERE zip = $1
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

MIT. See [LICENSE](https://github.com/BlueRival/zipcodekit-postgres-connector/blob/main/LICENSE).
