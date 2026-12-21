import { EntityManager } from "typeorm";
import type { ResolvedColumnFilter } from "./columnFilterOperations";
import { ROW_LIMIT } from "../../utils";
import { SelectTableRowsArgs, SqlSelectResult, RawRows } from "../types";
import {
  bindParam,
  Built,
  SENTINEL_ALIAS,
  asStringParams,
  buildWhereConditions,
  interpolateForDisplay,
  newParamAccumulator,
  stripSentinelAlias,
} from "./buildUtils";

export type SelectTableRowsBuildArgs = Pick<
  SelectTableRowsArgs,
  "orderBy" | "where" | "excludePks" | "projection" | "offset"
> & { limit: number; filters?: ResolvedColumnFilter[] };

export function buildSelectTableRows(
  em: EntityManager,
  target: string,
  args: SelectTableRowsBuildArgs,
): Built<RawRows> & { countRows: () => Promise<string> } {
  const escape = em.connection.driver.escape.bind(em.connection.driver);
  const acc = newParamAccumulator();
  const driver = em.connection.options.type;
  const textType = driver === "mysql" || driver === "mariadb" ? "CHAR" : "TEXT";

  const projection = args.projection?.filter(c => c.length > 0) ?? [];
  const selectClause =
    projection.length > 0 ? projection.map(c => escape(c)).join(", ") : "*";

  const filteredRows = em.createQueryBuilder().from(target, SENTINEL_ALIAS);

  const whereParts: string[] = [];
  if (args.where && args.where.length > 0) {
    whereParts.push(buildWhereConditions(args.where, escape, acc));
  }
  for (const { filter, condition } of args.filters ?? []) {
    const quote = escape("")[0];
    const column = escape(filter.column.split(quote).join(quote + quote));
    whereParts.push(
      condition(column, filter, value => `:${bindParam(acc, value)}`),
    );
  }
  if (args.excludePks && args.excludePks.length > 0) {
    args.excludePks.forEach(pkRow => {
      whereParts.push(
        `NOT (${buildWhereConditions(pkRow.values, escape, acc)})`,
      );
    });
  }
  if (whereParts.length > 0) {
    filteredRows.where(whereParts.join(" AND "), acc.namedParams);
  }

  let qb = filteredRows.clone().select(selectClause);
  if (args.orderBy && args.orderBy.length > 0) {
    args.orderBy.forEach((o, i) => {
      const col = escape(o.column);
      if (i === 0) {
        qb = qb.orderBy(col, o.direction);
      } else {
        qb = qb.addOrderBy(col, o.direction);
      }
    });
  }

  const [preLimitSql, preLimitRawParams] = qb.getQueryAndParameters();
  const displaySql = stripSentinelAlias(
    interpolateForDisplay(
      preLimitSql,
      asStringParams(preLimitRawParams),
      acc.paramTypes,
    ),
    escape,
  );

  qb = qb.limit(args.limit);
  if (args.offset !== undefined && args.offset > 0) {
    qb = qb.offset(args.offset);
  }

  const [rawSql, rawParams] = qb.getQueryAndParameters();
  const sql = stripSentinelAlias(rawSql, escape);

  return {
    sql,
    params: asStringParams(rawParams),
    displaySql,
    execute: async () => qb.getRawMany(),
    countRows: async () => {
      const [row] = await filteredRows
        .select(`CAST(COUNT(*) AS ${textType})`, "total")
        .getRawMany<{ total: string }>();
      return row.total;
    },
  };
}

export async function selectTableRowsPage(
  em: EntityManager,
  target: string,
  args: Omit<SelectTableRowsBuildArgs, "limit">,
): Promise<SqlSelectResult> {
  const query = buildSelectTableRows(em, target, {
    ...args,
    limit: ROW_LIMIT + 1,
  });
  const rows = await query.execute();
  let totalRowCount: string | undefined;
  if (!args.offset) {
    // The extra row tells us whether the first page contains the whole result.
    totalRowCount =
      rows.length > ROW_LIMIT ? await query.countRows() : String(rows.length);
  }
  return {
    rows,
    totalRowCount,
    isMutation: false,
    executionMessage: "",
    queryString: query.displaySql,
  };
}
