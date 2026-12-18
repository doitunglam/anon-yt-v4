import { useState, type ReactNode } from 'react';
import type { EpisodeDetail } from '@aio/contract';
import { Anchor, Box, Button, Card, Stack, Text, Title } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { MagnifyingGlassIcon } from '@phosphor-icons/react';
import { CategoryText, StatusPill, TID, UI } from '../../../../shared/ui';
import { CUT_STATUS_COLORS, CUT_STATUS_LABELS, cutMoveId } from '../../model/episodeDetailModel';
import { EpisodeRow } from '../EpisodeRow';
import classes from './EpisodeCutsCard.module.css';

/** The rows a long cut list shows before `Show more` (`REQ-video-ui-006` M3). */
const BOUNDED_ROWS = 4;

function timing(cut: EpisodeDetail['cuts'][number]): string {
  return `${cut.startSec.toFixed(1)}–${cut.endSec.toFixed(1)} s`;
}

/**
 * `Cuts` (`REQ-video-ui-006`): one flat shared-grid row per cut — `{chapter}.{order}`, timing
 * (hidden below `sm`), the narration on one ellipsized line, a dot status pill and a `Move` link to
 * the Playbook move (never a pinned version path), or `—` while unresolved. A row expands to its full
 * narration, scene intent and evidence. Long lists show four rows and `Show more` / `Show less`
 * without counts. Rendered once the shot list has created cuts.
 */
export function EpisodeCutsCard({ cuts }: { cuts: EpisodeDetail['cuts'] }): ReactNode {
  const [showAll, setShowAll] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const stacked = useMediaQuery('(max-width: 47.99em)') ?? false;
  if (cuts.length === 0) return null;

  const visible = showAll ? cuts : cuts.slice(0, BOUNDED_ROWS);
  const toggle = (id: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Card component="section" id="cuts" aria-labelledby="episode-cuts-heading" className={classes.card}>
      <Stack gap="sm">
        <Title order={2} id="episode-cuts-heading">
          {UI.episodeCutsSection.name}
        </Title>
        <Box component="ul" role="grid" aria-labelledby="episode-cuts-heading" className={classes.rows}>
          {visible.map((cut) => {
            const open = expanded.has(cut.id);
            const moveId = cutMoveId(cut.moveVersionId);
            return (
              <EpisodeRow
                key={cut.id}
                testId={TID.episodeCutRow}
                expanded={open}
                onToggle={() => toggle(cut.id)}
                stacked={stacked}
                metaClassName={classes.cutMeta}
                name={
                  <Text component="span" size="sm" fw={600} className={classes.order}>
                    {cut.chapterOrder}.{cut.order}
                  </Text>
                }
                summary={
                  <>
                    <Text component="span" size="sm" c="dimmed" className={classes.timing}>
                      {timing(cut)}
                    </Text>
                    <Text
                      component="span"
                      size="sm"
                      truncate={open ? undefined : 'end'}
                      className={classes.narration}
                    >
                      {cut.narration}
                    </Text>
                  </>
                }
                meta={
                  <>
                    <StatusPill
                      status={cut.status}
                      label={CUT_STATUS_LABELS[cut.status]}
                      color={CUT_STATUS_COLORS[cut.status]}
                    />
                    {moveId ? (
                      <Anchor href={`/playbook/${moveId}`} size="sm" className={classes.move}>
                        {UI.episodeCutMoveLink.name}
                      </Anchor>
                    ) : (
                      <Text component="span" size="sm" c="dimmed" aria-label="No move yet">
                        —
                      </Text>
                    )}
                  </>
                }
                detail={
                  <Stack gap="xs">
                    <Text size="sm" c="dimmed" className={classes.detailTiming}>
                      {timing(cut)}
                    </Text>
                    <Text size="sm" c="dimmed">
                      {cut.sceneNeed.intent}
                    </Text>
                    <CategoryText icon={MagnifyingGlassIcon}>
                      {cut.sceneNeed.evidence.replace(/^./, (c) => c.toUpperCase())} evidence
                    </CategoryText>
                  </Stack>
                }
              />
            );
          })}
        </Box>
        {cuts.length > BOUNDED_ROWS ? (
          <Button
            type="button"
            variant="subtle"
            size="compact-sm"
            className={classes.showMore}
            onClick={() => setShowAll((current) => !current)}
            mih={{ base: 44, sm: 'auto' }}
          >
            {showAll ? UI.showLessButton.name : UI.showMoreButton.name}
          </Button>
        ) : null}
      </Stack>
    </Card>
  );
}
