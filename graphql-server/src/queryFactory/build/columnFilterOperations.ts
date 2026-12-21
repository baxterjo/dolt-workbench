import type { DataSourceOptions } from "typeorm";
import {
  FilterField,
  FilterInputKind as Input,
  FilterOperand as Operand,
  FilterOperator,
} from "../../sqlSelects/columnFilter.model";
import { ColumnFilterMode as Mode } from "../../sqlSelects/selectTableRows.enums";
import type { ColumnFilter } from "../types";
import { jsonCondition } from "./jsonFilterCondition";

function filterColumnKind(name: string) {
  if (name.endsWith("[]")) return "other";
  if (/^jsonb?$/.test(name)) return "json";
  if (
    /^(tinyint|smallint|mediumint|integer|int[248]?|bigint|decimal|numeric|real|double|float[48]?|smallserial|serial|bigserial)\b/.test(
      name,
    )
  )
    return "number";
  if (/^(date|datetime|timestamp|timestamptz)\b/.test(name)) return "date";
  if (
    /^(char|character|varchar|nvarchar|nchar|bpchar|text|tinytext|mediumtext|longtext|clob|citext|enum|set)\b/.test(
      name,
    )
  )
    return "text";
  return "other";
}

type Driver = DataSourceOptions["type"];

type FilterContext = {
  dialect: "mysql" | "postgres" | "sqlite";
  engine: "dolt" | "mysql" | "doltgres" | "postgres" | "doltlite" | "sqlite";
  type: string;
  kind: ReturnType<typeof filterColumnKind>;
};

type BuildCondition = (
  column: string,
  filter: ColumnFilter,
  param: (value: string) => string,
) => string;

interface FilterHandler extends Omit<FilterOperator, "mode"> {
  condition: BuildCondition;
}

// An operation can share one handler across engines or pick one for an exact
// engine and column type. Undefined omits it from the menu and
// rejects it during query building.
export interface FilterOperation {
  resolve(context: FilterContext): FilterHandler | undefined;
}

function valueField(kind = Input.Text, placeholder = "Value"): FilterField {
  return {
    operand: Operand.value,
    kind,
    placeholder,
    required: kind !== Input.Text,
  };
}

function calendarComparison(
  label: string,
  comparison: "<" | ">",
): FilterOperation {
  return {
    resolve({ kind }) {
      if (kind !== "date") return undefined;
      return {
        label,
        fields: [valueField(Input.Date)],
        condition(column, { value }, param) {
          if (
            !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
            !Number.isFinite(Date.parse(value)) ||
            new Date(value).toISOString().slice(0, 10) !== value
          )
            throw new Error("Enter a valid calendar date.");
          return `DATE(${column}) ${comparison} ${param(value)}`;
        },
      };
    },
  };
}

const operations: Record<Mode, FilterOperation> = {
  [Mode.Equals]: {
    resolve({ dialect, type, kind }) {
      if (
        dialect === "postgres" &&
        ["json", "json[]", "xml", "xml[]"].includes(type)
      )
        return undefined;
      let input = Input.Text;
      if (kind === "number") input = Input.Number;
      if (type === "date") input = Input.Date;
      return {
        label: "Equals",
        fields: [valueField(input)],
        condition: (column, { value }, param) => `${column} = ${param(value)}`,
      };
    },
  },
  [Mode.Between]: {
    resolve({ kind }) {
      if (kind !== "number") return undefined;
      return {
        label: "Between",
        fields: [
          { ...valueField(Input.Number, "Lower bound"), label: "Lower bound" },
          {
            operand: Operand.upperBound,
            kind: Input.Number,
            placeholder: "Upper bound",
            label: "Upper bound",
            required: true,
            minimumOperand: Operand.value,
          },
        ],
        operandSeparator: " and ",
        condition(column, { value, upperBound }, param) {
          const number = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
          if (!upperBound || !number.test(value) || !number.test(upperBound))
            throw new Error("Enter both numeric bounds for Between.");
          return `${column} BETWEEN ${param(value)} AND ${param(upperBound)}`;
        },
      };
    },
  },
  [Mode.Before]: calendarComparison("Before", "<"),
  [Mode.After]: calendarComparison("After", ">"),
  [Mode.Contains]: {
    resolve({ dialect, kind }) {
      const cast = dialect === "mysql" ? "CHAR" : "TEXT";
      return {
        label: kind === "text" ? "Contains" : "Contains text",
        fields: [valueField()],
        condition(column, { value }, param) {
          const pattern = `%${value.replace(/[!%_]/g, "!$&")}%`;
          return `CAST(${column} AS ${cast}) LIKE ${param(pattern)} ESCAPE '!'`;
        },
      };
    },
  },
  [Mode.HasKey]: {
    resolve({ dialect, kind }) {
      if (kind !== "json") return undefined;
      return {
        label: "Has key",
        fields: [valueField(Input.Text, "Key name")],
        condition: (column, { value }, param) =>
          jsonCondition(column, [value], dialect, param),
      };
    },
  },
  [Mode.PathEquals]: {
    resolve({ dialect, kind }) {
      if (kind !== "json") return undefined;
      return {
        label: "Value at path equals",
        fields: [
          {
            operand: Operand.path,
            kind: Input.JsonPath,
            placeholder: "customer.active",
            label: "JSON path",
            required: true,
          },
          valueField(Input.Json, "JSON value"),
        ],
        operandSeparator: " = ",
        condition(column, { path, value }, param) {
          const keys = path?.split(".");
          if (!keys?.length || keys.some(key => !key.length))
            throw new Error("Enter a dot-separated JSON path.");
          return jsonCondition(column, keys, dialect, param, value);
        },
      };
    },
  },
};

export function filterContext(
  driver: Driver,
  isDolt: boolean,
  columnType: string,
): FilterContext {
  const type = columnType.trim().toLowerCase();
  const kind = filterColumnKind(type);
  switch (driver) {
    case "mysql":
    case "mariadb":
      return {
        type,
        kind,
        dialect: "mysql",
        engine: isDolt ? "dolt" : "mysql",
      };
    case "postgres":
      return {
        type,
        kind,
        dialect: "postgres",
        engine: isDolt ? "doltgres" : "postgres",
      };
    case "better-sqlite3":
    case "sqlite":
      return {
        type,
        kind,
        dialect: "sqlite",
        engine: isDolt ? "doltlite" : "sqlite",
      };
    default:
      throw new Error(`Unsupported column filter driver: ${driver}.`);
  }
}

export function filterOperators(context: FilterContext): FilterOperator[] {
  const operators: FilterOperator[] = [];
  for (const mode of Object.keys(operations) as Mode[]) {
    const handler = operations[mode].resolve(context);
    if (handler)
      operators.push({
        mode,
        label: handler.label,
        fields: handler.fields,
        operandSeparator: handler.operandSeparator,
      });
  }
  return operators;
}

export type ResolvedColumnFilter = {
  filter: ColumnFilter;
  condition: BuildCondition;
};

export function resolveColumnFilters(
  filters: ColumnFilter[],
  columns: Array<{ name: string; type: string }>,
  driver: Driver,
  isDolt: boolean,
): ResolvedColumnFilter[] {
  return filters.map(filter => {
    const column = columns.find(c => c.name === filter.column);
    if (!column) throw new Error(`Unknown filter column: ${filter.column}.`);
    const handler = operations[filter.mode].resolve(
      filterContext(driver, isDolt, column.type),
    );
    if (!handler)
      throw new Error(
        `${filter.mode} is unavailable for column ${column.name} (${column.type}).`,
      );
    return { filter, condition: handler.condition };
  });
}
