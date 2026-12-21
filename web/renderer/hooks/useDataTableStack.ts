import { useDataTableContext } from "@contexts/dataTable";
import {
  StackingParams,
  parseStackingParams,
  pushStack,
} from "@lib/dataTableParams";
import { useRouter } from "next/router";
import { useCallback, useMemo } from "react";

type Result = {
  stack: StackingParams;
  update: (next: StackingParams) => void;
  reset: () => void;
  resetAfterRowChange: () => void;
};

export default function useDataTableStack(): Result {
  const router = useRouter();
  const { columns } = useDataTableContext();
  const orderByParam = router.query.orderBy;
  const filterParam = router.query.filter;
  const whereParam = router.query.where;
  const hideParam = router.query.hide;
  const projectionParam = router.query.projection;

  const stack = useMemo(
    () => parseStackingParams(router.query, columns ?? []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      orderByParam,
      whereParam,
      filterParam,
      hideParam,
      projectionParam,
      columns,
    ],
  );

  const update = useCallback(
    (next: StackingParams) => pushStack(router, next),
    [router],
  );
  const reset = useCallback(() => {
    if (
      orderByParam === undefined &&
      whereParam === undefined &&
      filterParam === undefined &&
      hideParam === undefined &&
      projectionParam === undefined
    ) {
      return;
    }
    pushStack(router, {});
  }, [
    router,
    orderByParam,
    whereParam,
    filterParam,
    hideParam,
    projectionParam,
  ]);

  const resetAfterRowChange = () => {
    if (!stack.filters?.length) reset();
  };
  return { stack, update, reset, resetAfterRowChange };
}
