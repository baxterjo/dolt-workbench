import { registerEnumType } from "@nestjs/graphql";

export enum SortDirection {
  Asc = "ASC",
  Desc = "DESC",
}

registerEnumType(SortDirection, { name: "SortDirection" });

export enum ColumnFilterMode {
  Equals = "Equals",
  Contains = "Contains",
  Between = "Between",
  Before = "Before",
  After = "After",
  HasKey = "HasKey",
  PathEquals = "PathEquals",
}

registerEnumType(ColumnFilterMode, { name: "ColumnFilterMode" });
