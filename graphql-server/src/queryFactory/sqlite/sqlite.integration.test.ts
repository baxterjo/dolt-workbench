import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { DataSource } from "typeorm";
import { doltliteDriver } from "../../connections/doltliteDriver";
import { ColumnFilter } from "../types";
import { ColumnFilterMode } from "../../sqlSelects/selectTableRows.enums";
import { SchemaType } from "../../schemas/schema.enums";
import { SqliteQueryFactory } from ".";

let tmpDir: string;
let ds: DataSource;
let qf: SqliteQueryFactory;

const dbArgs = { databaseName: "testdb", refName: "main" };

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sqlite-qf-test-"));
  const dbFile = path.join(tmpDir, "testdb.db");
  fs.writeFileSync(dbFile, "");
  ds = new DataSource({
    type: "better-sqlite3",
    database: dbFile,
    driver: doltliteDriver,
    fileMustExist: true,
    statementCacheSize: 0,
    synchronize: false,
  });
  await ds.initialize();
  await ds.query(
    "CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL)",
  );
  await ds.query("CREATE VIEW user_names AS SELECT name FROM users");
  qf = new SqliteQueryFactory(ds);
});

afterAll(async () => {
  await ds.destroy();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("SqliteQueryFactory against a real doltlite database", () => {
  it("reports the database name from the file path", async () => {
    expect(await qf.databases()).toEqual(["testdb"]);
    expect(await qf.currentDatabase()).toEqual("testdb");
  });

  it("throws on createDatabase", async () => {
    await expect(qf.createDatabase({ databaseName: "other" })).rejects.toThrow(
      /Cannot create a database/,
    );
  });

  it("lists table names from sqlite_master", async () => {
    expect(await qf.getTableNames(dbArgs)).toEqual(["users"]);
  });

  it("introspects table info via PRAGMA-based getTable", async () => {
    const info = await qf.getTableInfo({ ...dbArgs, tableName: "users" });
    expect(info?.tableName).toEqual("users");
    const cols = info?.columns.map(c => c.name);
    expect(cols).toEqual(["id", "name"]);
    const pk = info?.columns.find(c => c.name === "id");
    expect(pk?.isPrimaryKey).toBe(true);
  });

  it("introspects view columns via the pragma fallback", async () => {
    const info = await qf.getTableInfo({ ...dbArgs, tableName: "user_names" });
    expect(info?.tableName).toEqual("user_names");
    expect(info?.columns.map(c => c.name)).toEqual(["name"]);
    expect(info?.columns[0].isPrimaryKey).toBe(false);
    expect(
      await qf.getTableInfo({ ...dbArgs, tableName: "missing_tbl" }),
    ).toBeUndefined();
  });

  it("finds a literal substring, edits the matching row by key and refreshes the same filter", async () => {
    await ds.query(
      "INSERT INTO users VALUES (410, '50%_! off'), (411, '50xyz! off')",
    );
    try {
      const args = {
        ...dbArgs,
        tableName: "users",
        filters: [
          { column: "id", mode: ColumnFilterMode.Contains, value: "41" },
          { column: "name", mode: ColumnFilterMode.Contains, value: "%_!" },
        ],
      };
      const result = await qf.selectTableRows(args);
      expect(result.rows).toEqual([{ id: 410, name: "50%_! off" }]);
      await qf.updateRow({
        ...dbArgs,
        tableName: "users",
        where: [{ column: "id", value: String(result.rows[0].id) }],
        set: [{ column: "name", value: "sold" }],
      });
      expect((await qf.selectTableRows(args)).rows).toEqual([]);
      expect(
        (
          await qf.selectTableRows({
            ...args,
            filters: [
              { column: "name", mode: ColumnFilterMode.Equals, value: "sold" },
            ],
          })
        ).rows,
      ).toEqual([{ id: 410, name: "sold" }]);
    } finally {
      await ds.query("DELETE FROM users WHERE id IN (410, 411)");
    }
  });

  it("counts the full filtered result on the first page and skips recounting on later pages", async () => {
    const args = { ...dbArgs, tableName: "count_items" };
    await ds.query(
      "CREATE TABLE count_items (id INTEGER PRIMARY KEY, label TEXT, active INTEGER)",
    );
    try {
      await ds.query(`WITH RECURSIVE nums(id) AS (
        SELECT 1 UNION ALL SELECT id + 1 FROM nums WHERE id < 150
      ) INSERT INTO count_items SELECT id,
        CASE WHEN id % 3 = 0 THEN 'other' ELSE 'match me' END,
        CASE WHEN id > 120 THEN 0 ELSE 1 END FROM nums`);

      expect((await qf.selectTableRows(args)).totalRowCount).toBe("150");
      const filtered = {
        ...args,
        where: [{ column: "active", value: "1" }],
        filters: [
          { column: "label", mode: ColumnFilterMode.Contains, value: "match" },
        ],
        excludePks: [{ values: [{ column: "id", value: "1" }] }],
        projection: ["label"],
        orderBy: [{ column: "id", direction: "DESC" as const }],
      };
      const first = await qf.selectTableRows(filtered);
      expect(first.totalRowCount).toBe("79");
      expect(first.rows).toHaveLength(51);
      const second = await qf.selectTableRows({ ...filtered, offset: 50 });
      expect(second.rows).toHaveLength(29);
      expect(second.totalRowCount).toBeUndefined();

      await qf.updateRow({
        ...args,
        where: [{ column: "id", value: "2" }],
        set: [{ column: "active", value: "0" }],
      });
      expect((await qf.selectTableRows(filtered)).totalRowCount).toBe("78");
      expect(
        (
          await qf.selectTableRows({
            ...args,
            where: [{ column: "id", value: "0" }],
          })
        ).totalRowCount,
      ).toBe("0");
    } finally {
      await ds.query("DROP TABLE count_items");
    }
  });

  it("filters numbers, calendar days, JSON keys and typed JSON values", async () => {
    const tableName = "typed_filters";
    await ds.query(
      "CREATE TABLE typed_filters (id INTEGER PRIMARY KEY, amount REAL, created DATETIME, doc JSON)",
    );
    try {
      for (const [i, active] of [true, "true", null, 1, false].entries()) {
        const doc = JSON.stringify({
          customer: { active },
          "key.with.dots": null,
        });
        await ds.query("INSERT INTO typed_filters VALUES (?, ?, ?, ?)", [
          i + 1,
          i - 1.5,
          `2026-12-2${i} 15:30:00`,
          doc,
        ]);
      }
      await ds.query(
        "INSERT INTO typed_filters VALUES (6, 20, '2026-12-26', '{}'), (7, 30, '2026-12-27', 'invalid')",
      );
      const ids = async (filter: ColumnFilter) => {
        const result = await qf.selectTableRows({
          ...dbArgs,
          tableName,
          filters: [filter],
          orderBy: [{ column: "id", direction: "ASC" }],
        });
        expect(result.totalRowCount).toEqual(String(result.rows.length));
        return result.rows.map(row => row.id);
      };
      await expect(
        ids({
          column: "amount",
          mode: ColumnFilterMode.HasKey,
          value: "customer",
        }),
      ).rejects.toThrow(/unavailable/);
      await expect(
        ids({ column: "missing", mode: ColumnFilterMode.Equals, value: "1" }),
      ).rejects.toThrow(/Unknown filter column/);
      expect(
        await ids({
          column: "amount",
          mode: ColumnFilterMode.Between,
          value: "-0.5",
          upperBound: "1.5",
        }),
      ).toEqual([2, 3, 4]);
      expect(
        await ids({
          column: "created",
          mode: ColumnFilterMode.Before,
          value: "2026-12-22",
        }),
      ).toEqual([1, 2]);
      expect(
        await ids({
          column: "created",
          mode: ColumnFilterMode.After,
          value: "2026-12-24",
        }),
      ).toEqual([6, 7]);
      expect(
        await ids({
          column: "doc",
          mode: ColumnFilterMode.HasKey,
          value: "key.with.dots",
        }),
      ).toEqual([1, 2, 3, 4, 5]);
      for (const [i, value] of [
        "true",
        '"true"',
        "null",
        "1",
        "false",
      ].entries()) {
        expect(
          await ids({
            column: "doc",
            mode: ColumnFilterMode.PathEquals,
            path: "customer.active",
            value,
          }),
        ).toEqual([i + 1]);
      }
      await ds.query("UPDATE typed_filters SET doc = jsonb(?) WHERE id = 6", [
        JSON.stringify({ customer: { extra: [true, 2], active: false } }),
      ]);
      const matchesCustomer = async (value: string) =>
        ids({
          column: "doc",
          mode: ColumnFilterMode.PathEquals,
          path: "customer",
          value,
        });
      expect(
        await matchesCustomer('{"active":false,"extra":[true,2.0]}'),
      ).toEqual([6]);
      expect(
        await matchesCustomer('{"active":false,"extra":[2,true]}'),
      ).toEqual([]);
      expect(await matchesCustomer('{"active":false}')).toEqual([5]);
      expect(
        await ids({
          column: "doc",
          mode: ColumnFilterMode.PathEquals,
          path: "customer.extra",
          value: "[true,2]",
        }),
      ).toEqual([6]);
    } finally {
      await ds.query("DROP TABLE typed_filters");
    }
  });

  it("gets primary key columns", async () => {
    expect(
      await qf.getTablePKColumns({ ...dbArgs, tableName: "users" }),
    ).toEqual(["id"]);
  });

  it("inserts a row through the dialect-neutral builder", async () => {
    const res = await qf.insertRow({
      ...dbArgs,
      tableName: "users",
      values: [
        { column: "id", value: "1", type: "int" },
        { column: "name", value: "alice" },
      ],
    });
    expect(res.rowsAffected).toEqual(1);
    expect(res.queryString).toEqual(
      `INSERT INTO "users"("id", "name") VALUES (1, 'alice')`,
    );
  });

  it("updates a row through the dialect-neutral builder", async () => {
    const res = await qf.updateRow({
      ...dbArgs,
      tableName: "users",
      set: [{ column: "name", value: "bob" }],
      where: [{ column: "id", value: "1", type: "int" }],
    });
    expect(res.rowsAffected).toEqual(1);
  });

  it("classifies a select via getSqlSelect", async () => {
    const res = await qf.getSqlSelect({
      ...dbArgs,
      queryString: "SELECT * FROM users",
    });
    expect(res.isMutation).toBe(false);
    expect(res.rows).toEqual([{ id: 1, name: "bob" }]);
  });

  it("classifies a mutation via getSqlSelect", async () => {
    const res = await qf.getSqlSelect({
      ...dbArgs,
      queryString: "INSERT INTO users VALUES (2, 'carol')",
    });
    expect(res.isMutation).toBe(true);
    expect(res.executionMessage).toEqual("Query OK, 1 row affected.");
  });

  it("returns views and triggers from getSchemas", async () => {
    const schemas = await qf.getSchemas(dbArgs);
    expect(schemas).toEqual([{ name: "user_names", type: SchemaType.View }]);
  });

  it("returns the schema definition from sqlite_master", async () => {
    const res = await qf.schemaDefinition({
      ...dbArgs,
      name: "users",
      kind: SchemaType.Table,
    });
    expect(res.rows[0].sql).toContain("CREATE TABLE users");
  });

  it("returns no procedures and rejects procedure calls", async () => {
    expect(await qf.getProcedures({ databaseName: "testdb" })).toEqual([]);
    await expect(
      qf.callProcedure({ ...dbArgs, name: "foo", args: [] }),
    ).rejects.toThrow(/Stored procedures are not supported/);
  });

  it("selects table rows with pagination", async () => {
    const rows = await qf.getTableRows(
      { ...dbArgs, tableName: "users" },
      { pkCols: ["id"], offset: 0 },
    );
    expect(rows.length).toEqual(2);
  });

  it("serializes interleaved queries through the mutex", async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, async (_, i) =>
        qf.getSqlSelect({
          ...dbArgs,
          queryString: `SELECT ${i} AS n`,
        }),
      ),
    );
    results.forEach((res, i) => {
      expect(res.rows).toEqual([{ n: i }]);
    });
  });

  it("drops a column via ALTER TABLE DROP COLUMN", async () => {
    await ds.query("CREATE TABLE tmp (a INTEGER PRIMARY KEY, b TEXT)");
    const res = await qf.dropColumn({
      ...dbArgs,
      tableName: "tmp",
      columnName: "b",
    });
    expect(res.queryString).toEqual(`ALTER TABLE "tmp" DROP COLUMN "b"`);
    const info = await qf.getTableInfo({ ...dbArgs, tableName: "tmp" });
    expect(info?.columns.map(c => c.name)).toEqual(["a"]);
  });
});
