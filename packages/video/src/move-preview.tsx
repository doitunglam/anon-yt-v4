import type { MoveBeat, MoveSlot, MoveSlotFill } from '@aio/contract';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { trackPreviewPainted } from './preview-readiness.js';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { computeBeatTimeline, type BeatTimingFrame } from './types.js';

export interface MovePreviewComponentProps extends Record<string, unknown> {
  moveName: string;
  variant: string;
  carries: 'graphic' | 'text';
  family: 'document' | 'illustration';
  slots: MoveSlot[];
  beats: MoveBeat[];
  fills: MoveSlotFill[];
  narrationText?: string;
  /**
   * Rendered inside another composition (an episode cut): the outer root owns the readiness
   * contract, so this one carries no `data-preview-*` markers of its own and a frame holds exactly
   * one `[data-preview-composition]`. It also shows only the content, without the
   * technical labels, and each beat moves the content it wraps.
   */
  embedded?: boolean;
  /** Frames on which anchored beats start, by beat name (see `computeBeatTimeline`). */
  beatStarts?: ReadonlyMap<string, number>;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * The fixed move preview composition (moved from Stage 3 `playbook-detail` with identical
 * behaviour and `data-beat` markers, REQ-video-016 M2).
 */
export function MovePreviewComposition({
  moveName,
  variant,
  carries,
  family,
  slots,
  beats,
  fills,
  narrationText,
  embedded = false,
  beatStarts,
}: MovePreviewComponentProps) {
  const frame = useCurrentFrame();
  const contentRef = useRef<HTMLDivElement>(null);
  const { fps } = useVideoConfig();
  const timeline = computeBeatTimeline(beats, fps, beatStarts);

  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content || embedded) return undefined;
    return trackPreviewPainted(content, beats.length > 0);
  }, [frame, moveName, variant, slots, beats, fills, narrationText, embedded]);

  const fillBySlot = new Map<string, MoveSlotFill>();
  for (const fill of fills) fillBySlot.set(fill.slot, fill);

  const background = family === 'document' ? '#f8f5ee' : '#eef3f8';
  const accent = carries === 'graphic' ? '#1d4ed8' : '#0f766e';

  const progressOf = (beat: BeatTimingFrame) =>
    beat.transitionFrames > 0
      ? clamp((frame - beat.startFrame) / beat.transitionFrames, 0, 1)
      : frame >= beat.startFrame
        ? 1
        : 0;

  const renderSlot = (slot: MoveSlot) => {
    const fill = fillBySlot.get(slot.name);
    const text = fill?.text ?? `[${slot.name}]`;

    if (slot.material === 'figure') {
      return (
        <div
          key={slot.name}
          style={{ fontSize: 84, fontWeight: 800, color: accent, lineHeight: 1.05 }}
        >
          {text}
        </div>
      );
    }
    if (slot.material === 'headline') {
      return (
        <div key={slot.name} style={{ fontSize: 42, fontWeight: 700, lineHeight: 1.2 }}>
          {text}
        </div>
      );
    }
    if (slot.material === 'filing-excerpt') {
      return (
        <blockquote
          key={slot.name}
          style={{
            margin: 0,
            padding: '16px 24px',
            borderLeft: `6px solid ${accent}`,
            backgroundColor: 'rgba(255, 255, 255, 0.8)',
            fontSize: 24,
            fontStyle: 'italic',
          }}
        >
          {text}
        </blockquote>
      );
    }
    return (
      <div key={slot.name} style={{ fontSize: 28, fontWeight: 500, color: '#1f2937' }}>
        {text}
      </div>
    );
  };

  // In an episode each beat wraps what it moves, so every beat keeps its marker without a label:
  // beat n brings in slot n. With more slots than beats the last beat brings in the rest; with more
  // beats than slots the extra ones move the last slot again.
  const groupCount = Math.min(slots.length, timeline.length);
  const renderBeatContent = () =>
    Array.from({ length: groupCount }, (_, index) => {
      const isLast = index === groupCount - 1;
      const own = timeline.slice(index, isLast ? undefined : index + 1);
      const shown = slots.slice(index, isLast ? undefined : index + 1);
      return own.reduceRight<ReactNode>((child, beat, depth) => {
        const progress = progressOf(beat);
        return (
          <div
            key={beat.name}
            data-beat={beat.name}
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 20,
              opacity: depth === 0 ? 0.4 + 0.6 * progress : 1,
              transform: `translateY(${(1 - progress) * 8}px)`,
            }}
          >
            {child}
          </div>
        );
      }, shown.map(renderSlot));
    });

  return (
    <AbsoluteFill
      ref={contentRef}
      data-preview-content={embedded ? undefined : ''}
      data-preview-composition={embedded ? undefined : ''}
      style={{
        backgroundColor: background,
        color: '#111827',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        padding: 48,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        boxSizing: 'border-box',
      }}
    >
      {!embedded && (
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            borderBottom: '2px solid rgba(17, 24, 39, 0.12)',
            paddingBottom: 16,
          }}
        >
          <div>
            <div style={{ fontSize: 18, fontWeight: 700, letterSpacing: '0.04em', color: accent }}>
              {moveName} — {variant}
            </div>
            <div style={{ fontSize: 14, color: '#4b5563', marginTop: 4 }}>
              {family} · {carries} · variant: {variant}
            </div>
          </div>
          <div style={{ fontSize: 14, fontFamily: 'monospace', color: '#4b5563' }}>
            frame {frame} @ {fps}fps
          </div>
        </div>
      )}

      <div
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: 20,
          padding: '24px 0',
        }}
      >
        {embedded ? (
          renderBeatContent()
        ) : (
          <>
            {slots.map(renderSlot)}

            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 12 }}>
              {timeline.map((beat) => {
                const progress = progressOf(beat);
                const isActive = frame >= beat.startFrame && frame < beat.endFrame;

                return (
                  <div
                    key={beat.name}
                    data-beat={beat.name}
                    style={{
                      padding: '8px 14px',
                      borderRadius: 8,
                      border: `2px solid ${isActive ? accent : 'rgba(17, 24, 39, 0.2)'}`,
                      backgroundColor: isActive
                        ? 'rgba(29, 78, 216, 0.1)'
                        : 'rgba(255, 255, 255, 0.7)',
                      opacity: 0.4 + 0.6 * progress,
                      transform: `translateY(${(1 - progress) * 8}px)`,
                      fontSize: 16,
                      fontWeight: 600,
                    }}
                  >
                    {beat.name} ({beat.startFrame}–{beat.endFrame}f)
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {narrationText && (
        <div
          style={{
            borderTop: '1px solid rgba(17, 24, 39, 0.12)',
            paddingTop: 12,
            fontSize: 18,
            color: '#374151',
          }}
        >
          “{narrationText}”
        </div>
      )}
    </AbsoluteFill>
  );
}
