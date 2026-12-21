import {
  ColumnForDataTableFragment,
  ColumnFilterOperatorFragment,
  ColumnFilterMode as Mode,
  FilterInputKind as Kind,
  FilterOperand as Operand,
} from "@gen/graphql-types";
import userEvent from "@testing-library/user-event";
import HeadCell from "./Table/HeadCell";
import { render, screen } from "@testing-library/react";
import { ReactElement } from "react";
import DataTable from ".";

jest.mock("@hooks/useDatabaseDetails", () => () => {
  return { databaseType: "Sqlite" };
});

const mockContext = jest.fn();
const mockRouter = jest.fn();
jest.mock("@contexts/dataTable", () => {
  return { useDataTableContext: () => mockContext() };
});
jest.mock("next/router", () => {
  return { useRouter: () => mockRouter() };
});
jest.mock(
  "@layouts/DataTableLayout",
  () =>
    ({ children }: { children: ReactElement }) =>
      children,
);
jest.mock("./AddRowsButton", () => () => null);
jest.mock("./Table", () => () => null);

const params = { databaseName: "db", tableName: "items", refName: "main" };
const numberField = {
  operand: Operand.Value,
  kind: Kind.Number,
  required: true,
  placeholder: "Value",
};
const id = {
  name: "id",
  type: "int",
  isPrimaryKey: true,
  filterOperators: [
    { mode: Mode.Equals, label: "Equals", fields: [numberField] },
    {
      mode: Mode.Contains,
      label: "Contains text",
      fields: [{ ...numberField, required: false, kind: Kind.Text }],
    },
  ],
};
const tenant = { ...id, name: "tenant" };
const label = { name: "label", type: "text", isPrimaryKey: false };
const schema = [tenant, id, label];

function setGrid(
  tableName: string,
  tableColumns?: ColumnForDataTableFragment[],
  columns = tableColumns,
) {
  mockContext.mockReturnValue({
    params: { ...params, tableName },
    rows: [],
    columns,
    tableColumns,
    tableShape: true,
  });
  const projection =
    columns === tableColumns ? undefined : columns?.map(c => c.name);
  mockRouter.mockReturnValue({ query: { projection } });
}

it("shows the projection action and explains why existing rows cannot be edited until the full key is visible", () => {
  setGrid("items", schema, [id, label]);
  const { rerender } = render(<DataTable params={params} />);
  const notice = "Show all primary-key columns to edit existing rows.";
  expect(screen.getByText(notice)).toBeVisible();
  expect(screen.getByText("Show all columns")).toBeVisible();

  setGrid("items", schema);
  rerender(<DataTable params={params} />);
  expect(screen.queryByText(notice)).not.toBeInTheDocument();
  expect(screen.queryByText("Show all columns")).not.toBeInTheDocument();
});

it.each([
  [
    "items",
    "Existing rows can’t be edited here because this table has no primary key.",
  ],
  ["dolt_log", "This system table is read-only."],
])(
  "waits for schema before explaining the editing restriction on %s",
  (tableName, notice) => {
    setGrid(tableName);
    const { rerender } = render(
      <DataTable params={{ ...params, tableName }} />,
    );
    expect(screen.queryByText(notice)).not.toBeInTheDocument();

    setGrid(tableName, [label]);
    rerender(<DataTable params={{ ...params, tableName }} />);
    expect(screen.getByText(notice)).toBeVisible();
  },
);

it.each([
  ["0", "0 rows"],
  ["1", "1 row"],
  ["1200", "1,200 rows"],
])(
  "displays the query total %s above the active filters",
  (totalRowCount, expected) => {
    setGrid("items", schema);
    mockContext.mockReturnValue({ ...mockContext(), totalRowCount });
    mockRouter.mockReturnValue({ query: { filter: '["id","Contains","4"]' } });
    render(<DataTable params={params} />);
    const count = screen.getByRole("status");
    expect(count).toHaveTextContent(expected);
    const filters = screen.getByRole("list", { name: "Active column filters" });
    expect(count.compareDocumentPosition(filters)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  },
);

it("switches an existing column filter to Contains and can remove it without disturbing the base query", async () => {
  const user = userEvent.setup();
  setGrid("items", schema);
  const filter = JSON.stringify(["id", "Equals", "12"]);
  const other = JSON.stringify(["tenant", "Equals", "7"]);
  const push = jest.fn().mockResolvedValue(true);
  mockRouter.mockReturnValue({
    query: { where: "label.sample", filter: [filter, other] },
    push,
  });
  render(
    <>
      <DataTable params={params} />
      <table>
        <thead>
          <tr>
            <HeadCell
              col={id}
              columns={schema}
              columnStatus={{}}
              setColumnStatus={jest.fn()}
              idx={1}
            />
          </tr>
        </thead>
      </table>
    </>,
  );
  await user.click(screen.getByLabelText("cell dropdown"));
  const input = screen.getByLabelText("Filter value for id");
  expect(input).toHaveValue(12);
  await user.selectOptions(
    screen.getByLabelText("Filter", { exact: true }),
    "Contains",
  );
  await user.clear(input);
  await user.type(input, "50%_!{Enter}");
  expect(
    screen.queryByLabelText("Filter value for id"),
  ).not.toBeInTheDocument();
  expect(push).toHaveBeenCalledWith(
    expect.objectContaining({
      query: expect.objectContaining({
        where: ["label.sample"],
        filter: [other, JSON.stringify(["id", "Contains", "50%_!"])],
      }),
    }),
  );
  await user.click(screen.getByRole("button", { name: "Remove filter on id" }));
  expect(push).toHaveBeenLastCalledWith(
    expect.objectContaining({
      query: expect.objectContaining({
        where: ["label.sample"],
        filter: [other],
      }),
    }),
  );
});

async function openColumnFilter(
  type: string,
  operator: ColumnFilterOperatorFragment,
) {
  const column = {
    name: "value",
    type,
    isPrimaryKey: true,
    filterOperators: [operator],
  };
  setGrid("items", [column]);
  const user = userEvent.setup();
  const push = jest.fn().mockResolvedValue(true);
  mockRouter.mockReturnValue({ query: {}, push });
  render(
    <table>
      <thead>
        <tr>
          <HeadCell
            col={column}
            columns={[column]}
            columnStatus={{}}
            setColumnStatus={jest.fn()}
            idx={0}
          />
        </tr>
      </thead>
    </table>,
  );
  await user.click(screen.getByLabelText("cell dropdown"));
  await user.selectOptions(
    screen.getByLabelText("Filter", { exact: true }),
    operator.mode,
  );
  return { user, push };
}

it("applies both numeric bounds from the header menu", async () => {
  const { user, push } = await openColumnFilter("decimal(10,2)", {
    mode: Mode.Between,
    label: "Between",
    fields: [
      { ...numberField, label: "Lower bound", placeholder: "Lower bound" },
      {
        ...numberField,
        operand: Operand.UpperBound,
        label: "Upper bound",
        placeholder: "Upper bound",
      },
    ],
  });
  expect(screen.queryByText("Has key")).not.toBeInTheDocument();
  await user.type(screen.getByLabelText("Lower bound"), "-2.5");
  await user.type(screen.getByLabelText("Upper bound"), "3.5{Enter}");
  expect(push).toHaveBeenCalledWith(
    expect.objectContaining({
      query: expect.objectContaining({
        filter: [JSON.stringify(["value", "Between", "-2.5", "3.5"])],
      }),
    }),
  );
});

it("uses a date picker for calendar-day comparisons", async () => {
  await openColumnFilter("timestamp", {
    mode: Mode.Before,
    label: "Before",
    fields: [{ ...numberField, kind: Kind.Date }],
  });
  expect(screen.getByLabelText("Filter value for value")).toHaveAttribute(
    "type",
    "date",
  );
});

it("validates and submits a typed value and a nested JSON path", async () => {
  const { user, push } = await openColumnFilter("json", {
    mode: Mode.PathEquals,
    label: "Value at path equals",
    fields: [
      {
        operand: Operand.Path,
        kind: Kind.JsonPath,
        required: true,
        label: "JSON path",
        placeholder: "customer.active",
      },
      {
        operand: Operand.Value,
        kind: Kind.Json,
        required: true,
        placeholder: "JSON value",
      },
    ],
  });
  await user.type(screen.getByLabelText("JSON path"), "customer.active");
  const input = screen.getByLabelText("Filter value for value");
  await user.type(input, "invalid{Enter}");
  expect(screen.getByText(/Enter valid JSON/)).toBeInTheDocument();
  await user.clear(input);
  await user.type(input, '"true"{Enter}');
  expect(push).toHaveBeenCalledWith(
    expect.objectContaining({
      query: expect.objectContaining({
        filter: [
          JSON.stringify(["value", "PathEquals", '"true"', "customer.active"]),
        ],
      }),
    }),
  );
});
