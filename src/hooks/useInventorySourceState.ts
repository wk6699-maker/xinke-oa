import { useState } from "react";

export interface FundsSourceFocus {
  type: string;
  id: string;
  keyword?: string;
}

/** 进销存溯源状态：列表/明细来源 id 与资金来源定位。 */
export function useInventorySourceState() {
  const [inventorySourceAsList, setInventorySourceAsList] = useState(false);
  const [inventorySourceId, updateInventorySourceId] = useState<string | undefined>();
  const setInventorySourceId = (value: Parameters<typeof updateInventorySourceId>[0]) => {
    setInventorySourceAsList(false);
    updateInventorySourceId(value);
  };
  const [fundsSourceFocus, setFundsSourceFocus] = useState<FundsSourceFocus | null>(null);

  return {
    inventorySourceAsList,
    setInventorySourceAsList,
    inventorySourceId,
    setInventorySourceId,
    updateInventorySourceId,
    fundsSourceFocus,
    setFundsSourceFocus,
  };
}
