import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useApi } from '../../shared/api';
import { useActionToast } from '../../shared/ui/useActionToast';

/**
 * Edits the episodes-in-production cap. Saving enqueues admission on the server, so a raise
 * admits waiting episodes immediately (REQ-video-018 M4).
 */
export function ProductionSettingsPage() {
  const { client } = useApi();
  const queryClient = useQueryClient();
  const { runWithToast } = useActionToast();
  const [value, setValue] = useState('1');
  const [busy, setBusy] = useState(false);
  /** The owner's in-progress edit wins over the query refresh that lands mid-typing. */
  const edited = useRef(false);

  const settingsQuery = useQuery({
    queryKey: ['production', 'settings'],
    queryFn: () => client.production.getSettings(),
  });

  useEffect(() => {
    if (settingsQuery.data && !edited.current) {
      setValue(String(settingsQuery.data.episodesInProduction));
    }
  }, [settingsQuery.data]);

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const entered = new FormData(event.currentTarget).get('episodesInProduction');
    const episodesInProduction = Number.parseInt(typeof entered === 'string' ? entered : value, 10);
    if (!Number.isInteger(episodesInProduction)) return;
    setBusy(true);
    try {
      await runWithToast(
        async () => {
          const updated = await client.production.updateSettings({ episodesInProduction });
          edited.current = false;
          setValue(String(updated.episodesInProduction));
          await queryClient.invalidateQueries({ queryKey: ['production', 'settings'] });
          return updated;
        },
        {
          pending: 'Saving production settings…',
          success: (updated) => `Episodes in production set to ${updated.episodesInProduction}`,
          errorPrefix: 'Could not save production settings',
        },
      );
    } catch {
      // Handled by toast
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page-stack">
      <section className="card" aria-labelledby="production-settings-heading">
        <h1 id="production-settings-heading" className="card__title">
          Production settings
        </h1>
        <form className="form-stack" onSubmit={(e) => void handleSave(e)}>
          <label htmlFor="episodes-in-production" className="form-label">
            Episodes in production (1–10)
          </label>
          <input
            id="episodes-in-production"
            name="episodesInProduction"
            className="input"
            type="number"
            min={1}
            max={10}
            value={value}
            onChange={(e) => {
              edited.current = true;
              setValue(e.target.value);
            }}
          />
          <div className="form-actions">
            <button type="submit" className="btn btn--primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
