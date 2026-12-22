export { AskAssistantButton, type AskAssistantButtonProps } from './components/AskAssistantButton';
export { ProposalCard, type ProposalCardProps } from './components/ProposalCard';
export {
  ProposedBadge,
  type OpenProposalSummaryValue,
  type ProposedBadgeProps,
} from './components/ProposedBadge';
export { AssistantPanel } from './components/AssistantPanel';
export {
  useAssistantStream,
  type AssistantStreamState,
  type UseAssistantStreamResult,
} from './hooks/useAssistantStream';
export {
  closeAssistant,
  openAssistant,
  selectAssistantItem,
  useAssistantUi,
  type AssistantUiState,
} from './model/assistantUiStore';
export type {
  AssistantApi,
  AssistantComponent,
  AssistantItemRefValue,
  AssistantPanelProps,
  AssistantThread,
  AssistantTurnValue,
  FakeAssistantServer,
  ProposalActionValue,
  ProposalValue,
  UnderstoodRequestValue,
} from './model/types';
