import { act, fireEvent, screen, waitFor } from '@testing-library/react';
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

it('[DR5] does not refresh a closed panel after a failed send and reloads on reopen', async () => {
  const server = makePanelServer(makeThread());
  let rejectSend: (error: Error) => void = () => undefined;
  server.api.sendMessage = () =>
    new Promise((_, reject) => {
      rejectSend = reject;
    });
  const panel = (open: boolean) => (
    <AssistantPanel api={server.api} threadId={THREAD_ID} open={open} />
  );
  const { rerender } = renderWithProviders(panel(true));
  await waitFor(() => expect(server.reads()).toBe(1));
  fireEvent.change(
    screen.getByRole(UI.assistantComposer.role, { name: UI.assistantComposer.name }),
    { target: { value: 'Hello' } },
  );
  fireEvent.click(
    screen.getByRole(UI.assistantSendButton.role, { name: UI.assistantSendButton.name }),
  );
  rerender(panel(false));
  await act(async () => rejectSend(new Error('Send failed')));
  expect(server.reads()).toBe(1);
  expect(screen.queryByText('Assistant is closed')).not.toBeInTheDocument();
  rerender(panel(true));
  await waitFor(() => expect(server.reads()).toBe(2));
  expect(screen.queryByText('Assistant is closed')).not.toBeInTheDocument();
});
