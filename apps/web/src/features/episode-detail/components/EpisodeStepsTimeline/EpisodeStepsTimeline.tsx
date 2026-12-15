import { useState } from 'react';
import type { EpisodeDetail } from '@aio/contract';
import { Box, Button, Card, Group, Stack, Text, Timeline, Title } from '@mantine/core';
import { CaretDownIcon, CircleIcon } from '@phosphor-icons/react';
import { ActorChip, IconAction, InfoTip, TID } from '../../../../shared/ui';

type Step = EpisodeDetail['steps'][number]['step'];
const steps: { key: Step; label: string }[] = [
  { key: 'investigation', label: 'Investigation' },
  { key: 'script', label: 'Script' },
  { key: 'material', label: 'Material' },
  { key: 'assembly', label: 'Assembly' },
];

export function EpisodeStepsTimeline({
  episode,
  pending,
  onApprove,
  onRework,
}: {
  episode: EpisodeDetail;
  pending: boolean;
  onApprove: (id: string) => void;
  onRework: (step: Step) => void;
}) {
  const [expanded, setExpanded] = useState<string[]>([]);
  return (
    <Card component="section" id="steps" aria-labelledby="steps-heading">
      <Group gap="xs">
        <Title order={2} id="steps-heading">
          Steps
        </Title>
        <InfoTip subject="steps" description="Outputs are reviewed as each step completes." />
      </Group>
      <Timeline active={episode.steps.length} bulletSize={32} mt="md">
        <Timeline.Item title="Series plan" bullet={<CircleIcon size={18} />}>
          <Text size="sm">
            {episode.topic.seriesPlanStatus === 'approved'
              ? 'Approved'
              : episode.topic.seriesPlanStatus}
          </Text>
        </Timeline.Item>
        {steps.map(({ key, label }) => {
          const step = episode.steps.find((item) => item.step === key);
          const started =
            step && ['running', 'held', 'done', 'failed', 'outdated'].includes(step.state);
          return (
            <Timeline.Item key={key} title={label} bullet={<CircleIcon size={18} />}>
              <Stack gap="xs" data-testid={TID.episodeStepSection(key)}>
                <Text size="sm">
                  {step?.state === 'held'
                    ? 'Waiting for review'
                    : (step?.state ?? 'waiting').replace(/^./, (c) => c.toUpperCase())}
                </Text>
                {(step?.outputs ?? []).map((output) => {
                  const open = expanded.includes(output.id);
                  return (
                    <Box key={output.id} data-testid={TID.episodeOutputRow}>
                      <Group wrap="nowrap" gap="xs">
                        <IconAction
                          label={`${open ? 'Collapse' : 'Expand'} ${output.name}`}
                          data-testid={TID.rowToggle}
                          aria-expanded={open}
                          onClick={() =>
                            setExpanded((old) =>
                              open ? old.filter((id) => id !== output.id) : [...old, output.id],
                            )
                          }
                        >
                          <CaretDownIcon size={16} />
                        </IconAction>
                        <Text truncate flex={1}>
                          {output.name}
                        </Text>
                        <ActorChip actor={output.approver === 'owner' ? 'you' : 'agent'} />
                        <Text size="sm">{output.status}</Text>
                        {episode.status === 'held' &&
                          output.status === 'proposed' &&
                          output.approver === 'owner' && (
                            <Button
                              variant="light"
                              disabled={pending}
                              onClick={() => onApprove(output.id)}
                            >
                              Approve
                            </Button>
                          )}
                      </Group>
                      {open && (
                        <Stack gap="xs">
                          {output.note && <Text>{output.note}</Text>}
                          {output.checklist.map((item) => (
                            <Text key={item}>{item}</Text>
                          ))}
                        </Stack>
                      )}
                    </Box>
                  );
                })}
                {started && episode.status !== 'producing' && episode.status !== 'waiting' && (
                  <Button variant="subtle" onClick={() => onRework(key)}>
                    Rework {label}
                  </Button>
                )}
              </Stack>
            </Timeline.Item>
          );
        })}
      </Timeline>
    </Card>
  );
}
