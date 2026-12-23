import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '../../../../test/render';
import { UI } from '../../lib/test-ids';
import { ChecklistRow } from './ChecklistRow';

describe('ChecklistRow', () => {
  it.each([
    [true, UI.checkPassedIcon.name],
    [false, UI.checkFailedIcon.name],
  ])(
    '[REQ-series-ui-007.S3] [REQ-playbook-ui-006.S2] shows the mark, whole criterion and whole note (passed: %s)',
    (passed, mark) => {
      const criterion = 'Every episode answers one question. '.repeat(6).trim();
      const note = 'Episodes 2 and 3 overlap. '.repeat(20).trim();
      renderWithProviders(
        <ChecklistRow passed={passed} criterion={criterion} note={note} testId="check" />,
      );
      expect(screen.getByRole('img', { name: mark })).toBeInTheDocument();
      for (const text of [criterion, note]) {
        expect(screen.getByText(text)).not.toHaveAttribute('data-truncate');
        expect(screen.getByText(text)).not.toHaveAttribute('data-line-clamp');
      }
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    },
  );
});
