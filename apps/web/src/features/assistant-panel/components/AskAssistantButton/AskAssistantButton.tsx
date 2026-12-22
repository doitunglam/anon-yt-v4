import { SparkleIcon } from '@phosphor-icons/react';
import { IconAction, UI } from '../../../../shared/ui';
import { closeAssistant, openAssistant, useAssistantUi } from '../../model/assistantUiStore';
import type { AssistantItemRefValue } from '../../model/types';

/**
 * `AskAssistantButton` — the one entry point to the shared assistant, in the app header beside
 * `ColorSchemeToggle` on every page (REQ-ai-support-001 M1, N1, `RULE-assistant-layer`).
 *
 * It opens the root-mounted panel with the current page's item selected and that item's request
 * prefilled, or with no item on a page that shows none. While the panel is open it closes it.
 */

export interface AskAssistantButtonProps {
  /** The item the current page shows, or `null` on a page without one. */
  item: AssistantItemRefValue | null;
  request?: string;
  /** Overrides the shared panel opener (a host with its own panel instance). */
  onAsk?: (item: AssistantItemRefValue | null, request?: string) => void;
}

export function AskAssistantButton({ item, request, onAsk }: AskAssistantButtonProps) {
  const { open } = useAssistantUi();
  return (
    <IconAction
      label={UI.askAssistantButton.name}
      variant={open ? 'light' : 'default'}
      size={44}
      aria-expanded={open}
      onClick={() => {
        if (onAsk) onAsk(item, request);
        else if (open) closeAssistant();
        else openAssistant(item, request ?? '');
      }}
    >
      <SparkleIcon size={20} aria-hidden />
    </IconAction>
  );
}
