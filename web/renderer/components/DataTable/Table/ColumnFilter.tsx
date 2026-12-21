import {
  ColumnFilterInput,
  ColumnFilterOperatorFragment,
  FilterInputKind as Kind,
  FilterOperand,
} from "@gen/graphql-types";
import useDataTableStack from "@hooks/useDataTableStack";
import { useState } from "react";
import css from "./index.module.css";

type Props = {
  column: string;
  operators: ColumnFilterOperatorFragment[];
  onClose: () => void;
};

const inputTypes = {
  [Kind.Text]: "text",
  [Kind.Number]: "number",
  [Kind.Date]: "date",
  [Kind.Json]: "text",
  [Kind.JsonPath]: "text",
} as const satisfies Record<Kind, string>;

function validationError(kind: Kind, value: string) {
  if (kind === Kind.JsonPath && value.split(".").some(key => !key.length))
    return "Enter a dot-separated path, such as customer.active.";
  if (kind === Kind.Json) {
    try {
      JSON.parse(value);
    } catch {
      return 'Enter valid JSON, for example true or "true".';
    }
  }
  return undefined;
}

export default function ColumnFilter({ column, operators, onClose }: Props) {
  const { stack, update } = useDataTableStack();
  const current = stack.filters?.find(f => f.column === column);
  const [selected, setSelected] = useState(current?.mode);
  const operator = operators.find(op => op.mode === selected) ?? operators[0];
  const [values, setValues] = useState<Record<FilterOperand, string>>({
    value: current?.value ?? "",
    path: current?.path ?? "",
    upperBound: current?.upperBound ?? "",
  });
  const [error, setError] = useState("");

  return (
    <form
      aria-label={`Filter ${column}`}
      className={css.columnFilter}
      onSubmit={event => {
        event.preventDefault();
        const filter: ColumnFilterInput = {
          column,
          mode: operator.mode,
          value: "",
        };
        for (const { operand, kind } of operator.fields) {
          const value = values[operand];
          const message = validationError(kind, value);
          if (message) {
            setError(message);
            return;
          }
          filter[operand] = value;
        }
        const otherFilters =
          stack.filters?.filter(f => f.column !== column) ?? [];
        update({ ...stack, filters: [...otherFilters, filter] });
        onClose();
      }}
    >
      <label>
        Filter
        <select
          value={operator.mode}
          onChange={event => {
            setSelected(
              operators.find(op => op.mode === event.target.value)?.mode,
            );
            setError("");
          }}
        >
          {operators.map(({ mode, label }) => (
            <option key={mode} value={mode}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {operator.fields.map(
        ({ operand, kind, placeholder, label, required, minimumOperand }) => (
          <input
            key={operand}
            type={inputTypes[kind]}
            step={kind === Kind.Number ? "any" : undefined}
            min={
              minimumOperand ? values[minimumOperand] || undefined : undefined
            }
            required={required}
            aria-label={label ?? `Filter value for ${column}`}
            placeholder={placeholder}
            value={values[operand]}
            onChange={event => {
              setValues({ ...values, [operand]: event.target.value });
              setError("");
            }}
          />
        ),
      )}
      {error && <p role="alert">{error}</p>}
      <button type="submit">Apply filter</button>
    </form>
  );
}
