import { Parent, ResolveField, Resolver } from "@nestjs/graphql";
import { ConnectionProvider } from "../connections/connection.provider";
import {
  filterContext,
  filterOperators,
} from "../queryFactory/build/columnFilterOperations";
import { FilterOperator } from "../sqlSelects/columnFilter.model";
import { Column } from "./column.model";

@Resolver(_of => Column)
export class ColumnResolver {
  constructor(private readonly conn: ConnectionProvider) {}

  @ResolveField(_returns => [FilterOperator])
  filterOperators(@Parent() column: Column): FilterOperator[] {
    const conn = this.conn.connection();
    return filterOperators(
      filterContext(conn.getDS().options.type, conn.isDolt, column.type),
    );
  }
}
