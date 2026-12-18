import type { ReactNode } from 'react';
import { Code, Group, Stack, Text } from '@mantine/core';
import { MagnifyingGlassIcon, PaintBrushIcon, ShapesIcon } from '@phosphor-icons/react';
import type { MoveCard as MoveCardData } from '@aio/contract';
import { CategoryText, ClickableCard, FadeClamp, StatusPill, TID } from '../../../../shared/ui';
import { playbookDetailHref } from '../../../../shared/navigation';
import {
  CARRIES_LABELS,
  EVIDENCE_LABELS,
  FAMILY_LABELS,
  MOVE_STATUS_COLORS,
  MOVE_STATUS_LABELS,
} from '../../model/moveDisplay';
import classes from './MoveCard.module.css';

export interface MoveCardProps {
  move: MoveCardData;
  /** Opens the move; without it the card's name is a plain link to the detail route. */
  onSelectMove?: (moveId: string) => void;
}

/**
 * One active move of the global library (`REQ-playbook-ui-001.M4`, `REQ-playbook-ui-008`, `D4`/`D6`).
 *
 * A flat `ClickableCard` whose one trigger is the move's name: the whole card answers the pointer
 * and the keyboard, while the name stays a real link to `/playbook/$moveId`. It leads with the
 * name and the lifecycle status dot pill, then the mono `Code` key and the tabular `v<n>`, the
 * faded `intent`, and one `CategoryText` per metadata dimension — evidence, carries, family. No
 * slot/beat counts, no `Inspect` button, no nested card (`REQ-playbook-ui-001.N2`).
 */
export function MoveCard({ move, onSelectMove }: MoveCardProps): ReactNode {
  return (
    <ClickableCard component="article" data-testid={TID.playbookMoveCard} className={classes.card}>
      <Stack gap={6} miw={0}>
        <Group
          data-testid={TID.playbookCardTitleRow}
          justify="space-between"
          align="center"
          wrap="nowrap"
          gap="xs"
          miw={0}
        >
          <ClickableCard.Trigger
            component="a"
            href={playbookDetailHref(move.moveId)}
            className={classes.name}
            data-truncate="end"
            mih={{ base: 44, sm: 'auto' }}
            onClick={(event) => {
              if (!onSelectMove) return;
              event.preventDefault();
              onSelectMove(move.moveId);
            }}
          >
            {move.name}
          </ClickableCard.Trigger>
          <ClickableCard.Layer>
            <StatusPill
              label={MOVE_STATUS_LABELS[move.status]}
              color={MOVE_STATUS_COLORS[move.status]}
              status={move.status}
              testId={TID.entityStatusBadge}
            />
          </ClickableCard.Layer>
        </Group>

        <Group data-testid={TID.playbookCardKeyRow} gap="sm" align="center" wrap="nowrap" miw={0}>
          <Code>{move.key}</Code>
          <Text component="span" size="sm" c="dimmed" className={classes.version}>
            {`v${move.versionNumber}`}
          </Text>
        </Group>

        <ClickableCard.Layer>
          <FadeClamp label="intent" lines={2} c="dimmed">
            {move.intent}
          </FadeClamp>
        </ClickableCard.Layer>

        <Group gap="lg" wrap="wrap" align="center">
          <CategoryText icon={MagnifyingGlassIcon} gap={6}>
            {move.evidenceTypes.map((evidence) => EVIDENCE_LABELS[evidence]).join(' · ')}
          </CategoryText>
          <CategoryText icon={PaintBrushIcon} gap={6}>
            {CARRIES_LABELS[move.carries]}
          </CategoryText>
          <CategoryText icon={ShapesIcon} gap={6}>
            {FAMILY_LABELS[move.family]}
          </CategoryText>
        </Group>
      </Stack>
    </ClickableCard>
  );
}
