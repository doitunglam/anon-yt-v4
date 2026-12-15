import { useState } from 'react';
import type { EpisodeDetail } from '@aio/contract';
import { Anchor, Box, Button, Card, Group, Stack, Text, Title } from '@mantine/core';
import { CaretDownIcon, MagnifyingGlassIcon } from '@phosphor-icons/react';
import { CategoryText, IconAction, TID } from '../../../../shared/ui';

export function EpisodeCutsCard({ cuts }: { cuts: EpisodeDetail['cuts'] }) {
  const [all, setAll] = useState(false);
  const [expanded, setExpanded] = useState<string[]>([]);
  if (!cuts.length) return null;
  return (
    <Card component="section" aria-labelledby="cuts-heading">
      <Stack>
        <Title order={2} id="cuts-heading">
          Cuts
        </Title>
        {(all ? cuts : cuts.slice(0, 4)).map((cut) => {
          const open = expanded.includes(cut.id);
          const moveId = cut.moveVersionId?.replace(/-v\d+$/u, '').replace(/_v\d+$/u, '');
          return (
            <Box key={cut.id} data-testid={TID.episodeCutRow}>
              <Group wrap="nowrap" gap="xs">
                <IconAction
                  label={`${open ? 'Collapse' : 'Expand'} cut ${cut.order}`}
                  data-testid={TID.rowToggle}
                  aria-expanded={open}
                  onClick={() =>
                    setExpanded((old) =>
                      open ? old.filter((id) => id !== cut.id) : [...old, cut.id],
                    )
                  }
                >
                  <CaretDownIcon size={16} />
                </IconAction>
                <Text truncate flex={1}>
                  {cut.chapterOrder}.{cut.order} · {cut.startSec.toFixed(1)}–{cut.endSec.toFixed(1)}{' '}
                  s · {cut.narration}
                </Text>
                {moveId ? <Anchor href={`/playbook/${moveId}`}>Move</Anchor> : <Text>—</Text>}
              </Group>
              {open && (
                <Stack gap="xs">
                  <Text>{cut.narration}</Text>
                  <Text>{cut.sceneNeed.intent}</Text>
                  <CategoryText icon={MagnifyingGlassIcon}>{cut.sceneNeed.evidence}</CategoryText>
                </Stack>
              )}
            </Box>
          );
        })}
        {cuts.length > 4 && (
          <Button variant="subtle" onClick={() => setAll(!all)}>
            {all ? 'Show less' : 'Show more'}
          </Button>
        )}
      </Stack>
    </Card>
  );
}
