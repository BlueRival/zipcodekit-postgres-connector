# PostgreSQL connector for Zipcode Kit

**Coming soon.** This package connects [Zipcode Kit](https://github.com/BlueRival/zipcodekit) to PostgreSQL with
PostGIS.

## Tables

All tables are in the schema `zipcodekit`. Areas are in square meters.

| Table        | One row for                      | Columns                                                                  |
| ------------ | -------------------------------- | ------------------------------------------------------------------------ |
| `points`     | each ZIP                         | `zip`, `lon`, `lat`, `land_m2`, `water_m2`, `point` (`geography`)        |
| `states`     | each ZIP in each of its states   | `zip`, `state` (`CO`), `fips` (`08`), `name`, `land_m2`, `water_m2`      |
| `counties`   | each ZIP in each of its counties | `zip`, `county` (`08059`), `name`, `state` (`CO`), `land_m2`, `water_m2` |
| `boundaries` | each ZIP                         | `zip`, `boundary` (`geometry`, SRID 4326)                                |
| `parts`      | each table above                 | `part`, `layout`, `year`: what the connector remembers                   |

A load updates the rows of these tables in one transaction and never replaces a table. Your own views and foreign
keys that point at them keep working.

## Queries

Look up a ZIP. `$1` is the ZIP:

```sql
SELECT lon, lat FROM zipcodekit.points WHERE zip = $1
```

All ZIPs in a state. `$1` is the state, such as `CO`:

```sql
SELECT zip FROM zipcodekit.states WHERE state = $1 ORDER BY zip
```

ZIPs near a point, the nearest first. `$1` is the longitude, `$2` the latitude, `$3` the distance in meters:

```sql
SELECT zip
FROM zipcodekit.points
WHERE ST_DWithin(point, ST_MakePoint($1, $2)::geography, $3)
ORDER BY point <-> ST_MakePoint($1, $2)::geography
```

The ZIP that holds a point. `$1` is the longitude, `$2` the latitude:

```sql
SELECT zip
FROM zipcodekit.boundaries
WHERE ST_Covers(boundary, ST_SetSRID(ST_MakePoint($1, $2), 4326))
```

## License

MIT
