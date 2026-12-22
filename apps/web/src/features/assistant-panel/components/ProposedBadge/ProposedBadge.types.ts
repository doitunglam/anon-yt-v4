import type { AssistantItemRefValue } from '../../model/types';

export interface OpenProposalSummaryValue {
  proposalId: string;
  threadId: string;
  item: AssistantItemRefValue;
  labels: string[];
  actionCount: number;
}
