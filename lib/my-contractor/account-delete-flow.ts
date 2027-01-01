import { bumpAccountEpoch } from "@/lib/my-contractor/plan-owner";
import {
  finishMyContractorCloudPushDelete,
  quiesceMyContractorCloudPushForDelete,
} from "@/lib/my-contractor/sync";

export async function runContractorAccountDelete<T>(deleteAction: () => Promise<T>): Promise<T> {
  bumpAccountEpoch();
  try {
    await quiesceMyContractorCloudPushForDelete();
    return await deleteAction();
  } finally {
    finishMyContractorCloudPushDelete();
  }
}
