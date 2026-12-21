import { Field, ObjectType, registerEnumType } from "@nestjs/graphql";
import { ColumnFilterMode } from "./selectTableRows.enums";

// GraphQL sends these names to the form as keys of ColumnFilterInput.
export const FilterOperand = {
  value: "value",
  upperBound: "upperBound",
  path: "path",
} as const;
export type FilterOperand = keyof typeof FilterOperand;

export enum FilterInputKind {
  Text = "Text",
  Number = "Number",
  Date = "Date",
  Json = "Json",
  JsonPath = "JsonPath",
}

registerEnumType(FilterOperand, { name: "FilterOperand" });
registerEnumType(FilterInputKind, { name: "FilterInputKind" });

@ObjectType()
export class FilterField {
  @Field(_type => FilterOperand)
  operand: FilterOperand;

  @Field(_type => FilterInputKind)
  kind: FilterInputKind;

  @Field()
  placeholder: string;

  @Field()
  required: boolean;

  @Field(_type => FilterOperand, { nullable: true })
  minimumOperand?: FilterOperand;

  @Field({ nullable: true })
  label?: string;
}

@ObjectType()
export class FilterOperator {
  @Field(_type => ColumnFilterMode)
  mode: ColumnFilterMode;

  @Field()
  label: string;

  @Field(_type => [FilterField])
  fields: FilterField[];

  @Field({ nullable: true })
  operandSeparator?: string;
}
