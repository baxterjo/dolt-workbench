import {
  getCellEditability,
  getTableColsFromQueryCols,
  isKeyless,
  queryShowingPKs,
} from "@components/CellButtons/utils";
import { useDataTableContext } from "@contexts/dataTable";
import {
  ColumnForDataTableFragment,
  RowForDataTableFragment,
} from "@gen/graphql-types";
import useRole from "@hooks/useRole";
import { ColumnStatus } from "@lib/tableTypes";
import { useRouter } from "next/router";
import { useMemo } from "react";
import Row from "./Row";
import PendingRow from "./PendingRow";

type Props = {
  rows: RowForDataTableFragment[];
  columns: ColumnForDataTableFragment[];
  isMobile?: boolean;
  columnStatus: ColumnStatus;
};

export default function Body(props: Props) {
  const { columns, tableColumns, params, pendingRow } = useDataTableContext();
  const { canWriteToDB } = useRole();
  const canEdit =
    getCellEditability(
      params.tableName,
      canWriteToDB,
      props.columns,
      tableColumns,
    ) === "editable";
  const { q } = useRouter().query;
  const showRowDropdown =
    !isKeyless(columns) && queryShowingPKs(props.columns, columns);
  const cols = useMemo(
    () => getTableColsFromQueryCols(props.columns, columns),
    [props.columns, columns],
  );

  const keyIndexes = useMemo(
    () => cols.flatMap((col, index) => (col.isPrimaryKey ? [index] : [])),
    [cols],
  );

  return (
    <tbody
      data-cy={`${
        props.isMobile ? "mobile-" : "desktop-"
      }db-data-table-table-body`}
    >
      {pendingRow && <PendingRow {...props} columns={cols} row={pendingRow} />}
      {props.rows.map((r, ridx) => (
        <Row
          // Keep an open editor attached to its row when filtered results change.
          // eslint-disable-next-line react/no-array-index-key
          key={
            canEdit
              ? JSON.stringify(
                  keyIndexes.map(i => r.columnValues[i]?.displayValue),
                )
              : ridx
          }
          columns={cols}
          canEdit={canEdit}
          row={r}
          ridx={ridx}
          q={q}
          isMobile={props.isMobile}
          columnStatus={props.columnStatus}
          showRowDropdown={showRowDropdown}
        />
      ))}
    </tbody>
  );
}
