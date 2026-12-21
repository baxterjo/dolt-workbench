export function jsonCondition(
  column: string,
  keys: string[],
  dialect: "mysql" | "postgres" | "sqlite",
  param: (value: string) => string,
  value?: string,
): string {
  // Keep the original JSON spelling when binding so large numbers retain their precision.
  const expected: unknown = value === undefined ? undefined : JSON.parse(value);
  if (dialect === "postgres") {
    const extract = keys.reduce(
      (expr, key) => `(${expr} -> CAST(${param(key)} AS text))`,
      `CAST(${column} AS jsonb)`,
    );
    return value === undefined
      ? `${extract} IS NOT NULL`
      : `${extract} = CAST(${param(value)} AS jsonb)`;
  }

  const path = "$" + keys.map(key => `.${JSON.stringify(key)}`).join("");
  if (dialect === "mysql") {
    return value === undefined
      ? `JSON_CONTAINS_PATH(${column}, 'one', ${param(path)}) = 1`
      : `JSON_EXTRACT(${column}, ${param(path)}) = JSON_EXTRACT(${param(value)}, '$')`;
  }

  // A SQLite column declared JSON can also contain ordinary non-JSON text.
  const doc = `CASE WHEN json_valid(${column}, 9) THEN ${column} END`;
  const type = `json_type(${doc}, ${param(path)})`;
  if (value === undefined) return `${type} IS NOT NULL`;
  if (expected === null) return `${type} = 'null'`;
  if (typeof expected === "boolean") return `${type} = '${expected}'`;
  if (typeof expected === "object") {
    // Compare the two trees by path and typed value. Object key order is
    // irrelevant; array indexes are part of each node's path.
    const subtree = `(${doc} -> ${param(path)})`;
    const kind = Array.isArray(expected) ? "array" : "object";
    return `(${type} = '${kind}' AND NOT EXISTS (
      SELECT 1 FROM (
        SELECT fullkey, type, atom, 1 AS delta FROM json_tree(${subtree})
        UNION ALL
        SELECT fullkey, type, atom, -1 AS delta FROM json_tree(${param(value)})
      ) AS nodes
      GROUP BY fullkey, CASE WHEN type = 'real' THEN 'integer' ELSE type END, atom
      HAVING SUM(delta) <> 0
    ))`;
  }
  const typeCheck =
    typeof expected === "number" ? "IN ('integer', 'real')" : "= 'text'";
  return `(${type} ${typeCheck} AND json_extract(${doc}, ${param(path)}) = json_extract(${param(value)}, '$'))`;
}
