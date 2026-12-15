import type { ReactNode } from 'react';
import { Group } from '@mantine/core';
import type { MoveVersionDetail } from '@aio/contract';
import { InfoTip, StatusPill, TID } from '../../../../shared/ui';
import {
  BUILD_STATUS_COLORS,
  BUILD_STATUS_LABELS,
  MOVE_STATUS_COLORS,
  MOVE_STATUS_LABELS,
} from '../../model/moveDetailModel';

export interface MoveStatusProps {
  version: MoveVersionDetail;
}

/** One short sentence per state, behind the `About move status` trigger (`REQ-playbook-ui-003.M2`). */
function statusExplanation(version: MoveVersionDetail): string {
  if (version.status === 'approved') return 'Approved versions are locked. Revise to change them.';
  if (version.status === 'rejected') return 'Rejected versions are kept for reference only.';
  switch (version.buildStatus) {
    case 'idle':
      return 'Build this version to draft, measure and review it.';
    case 'building':
      return 'The agent is building and reviewing this version.';
    case 'ready':
      return 'The build is done. Approve it once the checklist passes.';
    case 'failed':
      return 'The build stopped. Its activity names the failed task.';
  }
}

/**
 * The version's status in the profile header (`REQ-playbook-ui-003.M2`, `P3-R3`).
 *
 * The lifecycle pill (`Proposed` / `Approved` / `Rejected`) always shows; the build pill (`Idle` /
 * `Building` / `Ready` / `Failed`) shows beside it only while the version is `proposed`, so an
 * approved or rejected version never reads as two competing statuses. Both are the shared dot
 * pill; the `(i)` beside them opens one short explanation on click, tap or `Enter`, never on hover.
 */
export function MoveStatus({ version }: MoveStatusProps): ReactNode {
  return (
    <Group gap="xs" align="center" wrap="wrap">
      <StatusPill
        label={MOVE_STATUS_LABELS[version.status]}
        color={MOVE_STATUS_COLORS[version.status]}
        status={version.status}
        testId={TID.entityStatusBadge}
      />
      {version.status === 'proposed' ? (
        <StatusPill
          label={BUILD_STATUS_LABELS[version.buildStatus]}
          color={BUILD_STATUS_COLORS[version.buildStatus]}
          status={version.buildStatus}
          testId={TID.moveBuildStatusBadge}
          pulsing={version.buildStatus === 'building'}
        />
      ) : null}
      <InfoTip subject="move status" description={statusExplanation(version)} />
    </Group>
  );
}
