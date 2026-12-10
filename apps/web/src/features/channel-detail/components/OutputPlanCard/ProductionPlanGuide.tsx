import { useState, type ReactNode } from 'react';
import {
  Badge,
  Divider,
  Group,
  Paper,
  Stack,
  Text,
  ThemeIcon,
  Timeline,
  Title,
} from '@mantine/core';
import {
  DotsSixVerticalIcon,
  HandPalmIcon,
  MagicWandIcon,
  PencilSimpleIcon,
  PlusIcon,
  RobotIcon,
  TrashIcon,
  UserIcon,
} from '@phosphor-icons/react';
import { STEP_BULLETS } from './outputPlanBullets';
import { StepGateRow } from './StepGateRow';

function Section({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <Stack gap="xs">
      <Group gap="xs" wrap="nowrap">
        <ThemeIcon size={22} radius="xl" variant="light" color="gray" aria-hidden>
          <Text size="xs" fw={700} span>
            {n}
          </Text>
        </ThemeIcon>
        <Title order={4} size="h5">
          {title}
        </Title>
      </Group>
      <Stack gap="xs" pl={{ base: 0, sm: 30 }}>
        {children}
      </Stack>
    </Stack>
  );
}

function Legend({
  icon,
  label,
  children,
}: {
  icon: ReactNode;
  label: string;
  children: ReactNode;
}) {
  return (
    <Group gap="sm" wrap="nowrap" align="flex-start">
      <ThemeIcon size={28} variant="default" aria-hidden>
        {icon}
      </ThemeIcon>
      <Stack gap={0} miw={0}>
        <Text size="sm" fw={600}>
          {label}
        </Text>
        <Text size="sm" c="dimmed">
          {children}
        </Text>
      </Stack>
    </Group>
  );
}

/**
 * Visual how-to for the Production plan, shown in the `(i)` drawer. Every picture reuses the real
 * plan's icons and the real gate row, and section 3 is a live demo that never touches the plan.
 */
export function ProductionPlanGuide() {
  const [demoPaused, setDemoPaused] = useState(false);
  return (
    <Stack gap="lg">
      <Text size="sm">
        The production plan is the recipe every episode follows: which outputs get made, in what
        order, and where you want to step in.
      </Text>

      <Section n={1} title="Steps run top to bottom">
        <Paper withBorder p="sm" radius="md">
          <Timeline bulletSize={26} lineWidth={2} active={-1}>
            <Timeline.Item bullet={STEP_BULLETS.topic} title="Topic">
              <Text size="xs" c="dimmed">
                Series plan
              </Text>
            </Timeline.Item>
            <Timeline.Item bullet={STEP_BULLETS.script} title="Script">
              <Text size="xs" c="dimmed">
                Script → Disclaimer → Voice-over
              </Text>
            </Timeline.Item>
            <Timeline.Item bullet={STEP_BULLETS.assembly} title="Assembly">
              <Text size="xs" c="dimmed">
                Video → Thumbnail
              </Text>
            </Timeline.Item>
          </Timeline>
        </Paper>
        <Legend icon={<DotsSixVerticalIcon size={16} />} label="Drag to reorder">
          Outputs inside a step are made in the order shown. Drag the handle (or focus it and use
          the arrow keys) to change the order.
        </Legend>
      </Section>

      <Section n={2} title="Who checks each output">
        <Legend icon={<RobotIcon size={16} />} label="Agent">
          An AI checks the output and the episode moves on by itself.
        </Legend>
        <Legend icon={<UserIcon size={16} />} label="You">
          The episode waits for your sign-off on this output. Click the icon in a row to switch.
        </Legend>
      </Section>

      <Section n={3} title="Pause between steps">
        <Text size="sm" c="dimmed">
          At the bottom of every step there is a gate. Try it here:
        </Text>
        <Paper withBorder p="sm" radius="md">
          <Group justify="space-between" mb={4}>
            <Text size="xs" fw={600} c="dimmed">
              After Script
            </Text>
            <Badge size="xs" variant="light" color="yellow" tt="none">
              Try me · not saved
            </Badge>
          </Group>
          <StepGateRow
            paused={demoPaused}
            ariaLabel="Demo: pause after Script for review"
            onToggle={() => setDemoPaused((value) => !value)}
            withTestIds={false}
          />
          <Text size="sm" mt="xs" aria-live="polite">
            {demoPaused
              ? 'Solid yellow line: when Script is done, the episode stops until you approve it.'
              : 'Dashed line: the next step starts as soon as Script passes its checks.'}
          </Text>
        </Paper>
      </Section>

      <Section n={4} title="When an output fails its checks">
        <Legend icon={<MagicWandIcon size={16} />} label="AI repairs it">
          An agent rewrites the failing part and re-runs the checks. You only hear about it if it
          still fails.
        </Legend>
        <Legend icon={<HandPalmIcon size={16} />} label="I fix it">
          The episode stops and waits for you to fix the output by hand.
        </Legend>
        <Text size="xs" c="dimmed">
          Pick one with the control next to the Production plan title.
        </Text>
      </Section>

      <Divider />

      <Section n={5} title="Change the plan">
        <Legend icon={<PlusIcon size={16} />} label="Add output">
          Adds a new output to a step.
        </Legend>
        <Legend icon={<PencilSimpleIcon size={16} />} label="Edit">
          Changes an output&apos;s brief: what the agent should make.
        </Legend>
        <Legend icon={<TrashIcon size={16} />} label="Delete">
          Removes the output from every future episode.
        </Legend>
      </Section>
    </Stack>
  );
}
