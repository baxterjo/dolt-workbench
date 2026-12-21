import { useDataTableContext } from "@contexts/dataTable";
import useDataTableStack from "@hooks/useDataTableStack";
import { FiX } from "react-icons/fi";
import css from "./index.module.css";

export default function ActiveColumnFilters() {
  const { stack, update } = useDataTableStack();
  const { tableColumns } = useDataTableContext();
  if (!stack.filters?.length) return null;
  return (
    <ul aria-label="Active column filters" className={css.filters}>
      {stack.filters.map(filter => {
        const { column, mode } = filter;
        const operator = tableColumns
          ?.find(c => c.name === column)
          ?.filterOperators.find(op => op.mode === mode);
        const operands = operator?.operandSeparator
          ? operator.fields
              .map(field => filter[field.operand])
              .join(operator.operandSeparator)
          : JSON.stringify(filter.value);
        return (
          <li key={column}>
            <button
              type="button"
              aria-label={`Remove filter on ${column}`}
              onClick={() =>
                update({
                  ...stack,
                  filters: stack.filters?.filter(f => f.column !== column),
                })
              }
            >
              {column} {(operator?.label ?? mode).toLowerCase()} {operands}{" "}
              <FiX aria-hidden="true" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
