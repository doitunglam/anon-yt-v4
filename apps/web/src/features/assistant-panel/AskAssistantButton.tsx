import { openAssistant } from './AssistantPanel';
import type { AssistantItemRefValue } from './types';

/**
 * `AskAssistantButton` — the one entry point every item page uses to open the shared assistant
 * panel with that item selected and an optional request prefilled (REQ-ai-support-001 M1, N1).
 *
 * It never mounts a second chat surface: it hands the selection to the root-mounted panel.
 */

export interface AskAssistantButtonProps {
  item: AssistantItemRefValue;
  request?: string;
  /** Overrides the shared panel opener (a host with its own panel instance). */
  onAsk?: (item: AssistantItemRefValue, request?: string) => void;
}

export function AskAssistantButton({ item, request, onAsk }: AskAssistantButtonProps) {
  return (
    <button
      type="button"
      className="ask-assistant-button"
      onClick={() => {
        if (onAsk) onAsk(item, request);
        else openAssistant(item, request ?? '');
      }}
    >
      Ask Assistant
    </button>
  );
}
