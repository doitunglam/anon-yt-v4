import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { useReturnToOpener } from './useReturnToOpener';
import { renderWithProviders } from '../../../../test/render';

/** A page with a header `Edit` button and an `Add value` link that its save removes. */
function Page() {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const remember = useReturnToOpener(open, 'Edit thing');
  const openEditor = () => {
    remember();
    setOpen(true);
  };
  return (
    <>
      <header>
        <button type="button" onClick={openEditor}>
          Edit thing
        </button>
      </header>
      {saved ? null : (
        <button type="button" onClick={openEditor}>
          Add value
        </button>
      )}
      {open ? (
        <>
          <button type="button" onClick={() => setOpen(false)}>
            Close
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              setSaved(true);
            }}
          >
            Save
          </button>
        </>
      ) : null}
    </>
  );
}

describe('useReturnToOpener', () => {
  it('[DR8] returns focus to the opener, or to the header Edit button once the opener is gone', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Page />);
    const addValue = screen.getByRole('button', { name: 'Add value' });

    await user.click(addValue);
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(addValue).toHaveFocus();

    await user.click(addValue);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit thing' })).toHaveFocus());
  });
});
