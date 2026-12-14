import { PLAYBOOK_DEFAULTS, type MoveUse, type MoveVersionDetail } from '@aio/contract';
import { Player } from '@remotion/player';
import { useEffect, useState } from 'react';
import {
  MovePreviewComposition,
  computeTotalDurationInFrames,
  type MovePreviewCompositionProps,
} from './MovePreviewComposition';

export interface MovePreviewPlayerProps {
  moveName: string;
  version: MoveVersionDetail;
  uses?: MoveUse[];
}

export function MovePreviewPlayer({ moveName, version, uses = [] }: MovePreviewPlayerProps) {
  const defaultVariant = version.sample?.variant ?? version.variants[0] ?? 'default';
  const [selectedSourceId, setSelectedSourceId] = useState<string>('sample');
  const [selectedVariant, setSelectedVariant] = useState<string>(defaultVariant);

  useEffect(() => {
    setSelectedSourceId('sample');
    setSelectedVariant(version.sample?.variant ?? version.variants[0] ?? 'default');
  }, [version.id, version.sample?.variant, version.variants]);

  const activeUse =
    selectedSourceId === 'sample' ? null : (uses.find((u) => u.id === selectedSourceId) ?? null);

  const activeFills = activeUse ? activeUse.fills : (version.sample?.fills ?? []);
  const activeNarration = activeUse ? `Cut ${activeUse.cutRef}` : version.sample?.narrationText;
  const durationInFrames = computeTotalDurationInFrames(version.beats, PLAYBOOK_DEFAULTS.fps);

  const inputProps: MovePreviewCompositionProps = {
    moveName,
    variant: selectedVariant,
    carries: version.carries,
    family: version.family,
    slots: version.slots,
    beats: version.beats,
    fills: activeFills,
    narrationText: activeNarration,
  };

  function handleSourceChange(nextSourceId: string) {
    setSelectedSourceId(nextSourceId);
    if (nextSourceId === 'sample') {
      setSelectedVariant(version.sample?.variant ?? version.variants[0] ?? 'default');
      return;
    }
    const found = uses.find((u) => u.id === nextSourceId);
    if (found) {
      setSelectedVariant(found.variant);
    }
  }

  return (
    <div className="panel">
      <div className="panel__header">
        <div>
          <h2 className="panel__title">Remotion Preview</h2>
          <p className="muted">
            Data-driven composition at {PLAYBOOK_DEFAULTS.fps} fps ({durationInFrames} frames)
          </p>
        </div>
        <div className="row" style={{ gap: '0.75rem', flexWrap: 'wrap' }}>
          <label className="field" style={{ minWidth: '140px' }}>
            <span className="field__label">Variant</span>
            <select
              aria-label="Variant"
              className="input"
              value={selectedVariant}
              onChange={(e) => setSelectedVariant(e.target.value)}
            >
              {version.variants.map((variant) => (
                <option key={variant} value={variant}>
                  {variant}
                </option>
              ))}
            </select>
          </label>

          <label className="field" style={{ minWidth: '180px' }}>
            <span className="field__label">Preview Source</span>
            <select
              aria-label="Preview Source"
              className="input"
              value={selectedSourceId}
              onChange={(e) => handleSourceChange(e.target.value)}
            >
              <option value="sample">Version Sample</option>
              {uses.map((use) => (
                <option key={use.id} value={use.id}>
                  Move Use: {use.cutRef} ({use.variant})
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div style={{ marginTop: '0.75rem' }}>
        <Player
          component={MovePreviewComposition}
          inputProps={inputProps}
          fps={PLAYBOOK_DEFAULTS.fps}
          durationInFrames={durationInFrames}
          compositionWidth={1280}
          compositionHeight={720}
          controls
          style={{ width: '100%', maxWidth: '720px', aspectRatio: '16 / 9' }}
        />
      </div>
    </div>
  );
}
