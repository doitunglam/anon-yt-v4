import { useEffect, useRef, type ReactNode } from 'react';
import { Button, Code, Group, Paper, Text } from '@mantine/core';
import { CheckCircleIcon } from '@phosphor-icons/react';
import { playbookDetailHref } from '../../../../shared/navigation';
import { UI } from '../../../../shared/ui';

/** The move a `pulled` scene need matched, as the banner shows it (`P3-R2`). */
export interface MatchedMove {
  moveId: string;
  name: string;
  versionNumber: number;
  /** The variant the matcher suggests for this need (`Code`). */
  suggestedVariant: string;
}

export interface SceneNeedMatchBannerProps {
  match: MatchedMove;
  /** Opens the matched move; without it `Open move` is a plain link to the detail route. */
  onOpenMove?: (moveId: string) => void;
}

/**
 * The compact result region `/playbook` shows after a `pulled` scene need (`REQ-playbook-ui-002.M4`,
 * `P3-R2`): who matched, on which version, in which variant, and one way onward.
 *
 * It takes focus when it appears so a keyboard user lands on the outcome instead of being dropped
 * back at the page top; `Open move` leads to `/playbook/$moveId` and is the region's only action.
 */
export function SceneNeedMatchBanner({ match, onOpenMove }: SceneNeedMatchBannerProps): ReactNode {
  const bannerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // The dialog that just closed returns focus to its trigger on a 10 ms timer after this commit.
    // Claiming the banner in the microtask after the commit — once the dialog has recorded the
    // element it would restore to — makes the banner the focused element when that timer checks,
    // so a keyboard user lands on the outcome instead of being pulled back to the trigger.
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) bannerRef.current?.focus({ preventScroll: true });
    });
    return () => {
      cancelled = true;
    };
  }, [match.moveId]);

  return (
    <Paper
      ref={bannerRef}
      role={UI.sceneNeedMatchBanner.role}
      aria-label={UI.sceneNeedMatchBanner.name}
      tabIndex={-1}
      withBorder
      p="md"
      radius="md"
    >
      <Group justify="space-between" align="center" wrap="wrap" gap="sm">
        <Group gap="sm" align="center" wrap="wrap" miw={0}>
          <CheckCircleIcon size={20} aria-hidden />
          <Text component="span" fw={650}>
            {match.name}
          </Text>
          <Text component="span" size="sm" c="dimmed">
            {`v${match.versionNumber}`}
          </Text>
          <Code>{match.suggestedVariant}</Code>
        </Group>
        <Button
          component="a"
          href={playbookDetailHref(match.moveId)}
          variant="default"
          mih={{ base: 44, sm: 'auto' }}
          onClick={(event) => {
            if (!onOpenMove) return;
            event.preventDefault();
            onOpenMove(match.moveId);
          }}
        >
          {UI.openMatchedMoveButton.name}
        </Button>
      </Group>
    </Paper>
  );
}
