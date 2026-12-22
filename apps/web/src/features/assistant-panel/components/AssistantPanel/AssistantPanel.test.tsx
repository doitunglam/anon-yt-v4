import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { UI } from '../../../../shared/ui';
import { makePanelServer, makeThread, THREAD_ID } from '../../../../test/assistant-fixtures';
import { renderWithProviders } from '../../../../test/render';
import { AssistantPanel } from './AssistantPanel';

it('[DR6] keeps focus on a mode control when the panel rerenders', async () => {
  const server = makePanelServer(makeThread());
  renderWithProviders(<AssistantPanel api={server.api} threadId={THREAD_ID} open />);
  const mode = screen.getByRole(UI.assistantYoloMode.role, { name: UI.assistantYoloMode.name });
  mode.focus();
  fireEvent.click(mode);
  expect(mode).toHaveFocus();
  await waitFor(() => expect(mode).toHaveFocus());
});
