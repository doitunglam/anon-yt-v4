import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Code, Group, Select, Stack, Text, Title } from '@mantine/core';
import { MagnifyingGlassIcon, PaintBrushIcon, ShapesIcon } from '@phosphor-icons/react';
import type { MoveDetail } from '@aio/contract';
import { useApi } from '../../../../shared/api';
import { useAssistantItem } from '../../../../shared/assistant/item-registry';
import { CategoryText, EntityHeader, FadeClamp, TID, UI } from '../../../../shared/ui';
import { MoveActivityZone } from '../../components/MoveActivityZone';
import { MoveChecklistCard } from '../../components/MoveChecklistCard';
import { MovePreviewPlayer } from '../../components/MovePreviewPlayer';
import { MoveSpecCard } from '../../components/MoveSpecCard';
import { MoveStatus } from '../../components/MoveStatus';
import { MoveUsesCard } from '../../components/MoveUsesCard';
import { useMoveEventsStream, usePlaybookMoveWrites } from '../../hooks';
import { AddMoveUseModal, type AddMoveUseValues } from '../../modals/AddMoveUseModal';
import { ReviseMoveModal } from '../../modals/ReviseMoveModal';
import {
  CARRIES_LABELS,
  INSTANT_DROPDOWN,
  EVIDENCE_LABELS,
  FAMILY_LABELS,
  anyVersionBuilding,
  canApprove,
  canBuild,
  canReject,
  defaultMoveUseAnchors,
  defaultMoveUseFills,
  isNotFound,
  readErrorMessage,
  selectVersion,
  versionOptionLabel,
  versionsNewestFirst,
} from '../../model/moveDetailModel';
import {
  MoveCardsSkeleton,
  MoveHeaderSkeleton,
  MoveLoadErrorAlert,
  MoveNotFoundAlert,
} from './PlaybookDetailSkeleton';
import classes from './PlaybookDetailPage.module.css';

export interface PlaybookDetailPageProps {
  moveId: string;
}

/**
 * `/playbook/$moveId` on the Studio desk entity template (`REQ-playbook-014`, `REQ-playbook-015`,
 * `REQ-playbook-ui-003`..`010`).
 *
 * The profile `EntityHeader` (one `h1`, the lifecycle pill plus the build pill while proposed, the
 * mono key, `v<n>`, the metadata as `CategoryText`, the faded intent, the `Version` switcher and the
 * version's lifecycle actions), the conditional `Build activity` directly under it, then `Move
 * preview`, `Specification`, `Move checklist` and `Move uses`. No breadcrumbs and no back button:
 * the sidebar's `Playbook` row is the way back (`REQ-playbook-ui-001.S6`).
 *
 * Every write goes through one lock (`usePlaybookMoveWrites`), so while any action is pending every
 * action control is disabled and a second attempt sends nothing. `Reject` confirms in place;
 * `Revise move` and `Add move use` are dialogs, never inline forms.
 */
export function PlaybookDetailPage({ moveId }: PlaybookDetailPageProps): ReactNode {
  const { orpc } = useApi();
  const queryClient = useQueryClient();
  const moveQuery = useQuery(orpc.playbook.getMove.queryOptions({ input: { moveId } }));
  const move = moveQuery.data ?? null;
  useAssistantItem(
    move
      ? {
          kind: 'move',
          id: move.id,
          title: move.name,
          request: `Work on the "${move.name}" playbook move`,
        }
      : null,
  );

  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [confirmReject, setConfirmReject] = useState(false);
  const [reviseOpen, setReviseOpen] = useState(false);
  const [addUseOpen, setAddUseOpen] = useState(false);
  const [focusUseId, setFocusUseId] = useState<string | null>(null);
  const activityRef = useRef<HTMLElement | null>(null);
  const focusActivityOnRender = useRef(false);

  const version = move ? selectVersion(move, selectedVersionId) : null;
  const versionId = version?.id ?? null;

  const usesQuery = useQuery(
    orpc.playbook.listMoveUses.queryOptions({
      input: { versionId: versionId ?? '' },
      enabled: versionId !== null,
    }),
  );

  const writes = usePlaybookMoveWrites(moveId);
  const applyServerState = useCallback(
    (fresh: MoveDetail) => {
      queryClient.setQueryData(orpc.playbook.getMove.queryKey({ input: { moveId } }), fresh);
    },
    [moveId, orpc, queryClient],
  );
  const live = useMoveEventsStream(moveId, version, applyServerState);

  // A new move starts from its own active version with nothing open.
  useEffect(() => {
    setSelectedVersionId(null);
    setConfirmReject(false);
    setReviseOpen(false);
    setAddUseOpen(false);
  }, [moveId]);

  // Another version's in-place confirmation never carries over to the one now shown.
  useEffect(() => {
    setConfirmReject(false);
  }, [versionId]);

  const moveName = move?.name ?? null;
  useEffect(() => {
    if (moveName) document.title = `${moveName} — Playbook — All-in-One Studio`;
  }, [moveName]);

  // After a started revision the new version's activity takes focus once it renders (`M1`).
  useEffect(() => {
    if (!focusActivityOnRender.current || !activityRef.current) return;
    focusActivityOnRender.current = false;
    activityRef.current.focus({ preventScroll: false });
  });

  const clearFocusUse = useCallback(() => setFocusUseId(null), []);

  if (moveQuery.isError && !move) {
    return isNotFound(moveQuery.error) ? (
      <MoveNotFoundAlert />
    ) : (
      <MoveLoadErrorAlert reason={readErrorMessage(moveQuery.error)} />
    );
  }

  if (!move || !version || (selectedVersionId === null && usesQuery.isPending)) {
    return (
      <Stack gap="lg" data-testid={TID.playbookDetailLoading} aria-busy>
        <MoveHeaderSkeleton />
        <MoveCardsSkeleton />
      </Stack>
    );
  }

  const { writePending } = writes;
  const building = anyVersionBuilding(move);
  const uses = usesQuery.data ?? [];
  const touch = { mih: { base: 44, sm: 'auto' } } as const;

  async function startRevision(notes: string): Promise<boolean> {
    const outcome = await writes.reviseMove(notes);
    if (!outcome.ok || !outcome.result) return false;
    setSelectedVersionId(outcome.result.version.id);
    focusActivityOnRender.current = true;
    return true;
  }

  async function createUse(values: AddMoveUseValues): Promise<boolean> {
    if (!version) return false;
    const outcome = await writes.createMoveUse({
      moveVersionId: version.id,
      cutRef: values.cutRef,
      variant: values.variant,
      fills: defaultMoveUseFills(version),
      anchors: defaultMoveUseAnchors(version),
    });
    if (!outcome.ok || !outcome.result) return false;
    setFocusUseId(outcome.result.id);
    return true;
  }

  const actions: ReactNode[] = [
    <Select
      key="version"
      aria-label={UI.moveVersionSelect.name}
      data={versionsNewestFirst(move).map((candidate) => ({
        value: candidate.id,
        label: versionOptionLabel(candidate),
      }))}
      value={version.id}
      allowDeselect={false}
      comboboxProps={INSTANT_DROPDOWN}
      onChange={(next) => {
        if (next) setSelectedVersionId(next);
      }}
      className={classes.versionSelect}
      classNames={{ input: classes.touchInput }}
    />,
  ];

  if (canBuild(version)) {
    actions.push(
      <Button
        key="build"
        type="button"
        variant="filled"
        disabled={writePending}
        onClick={() => void writes.buildVersion(version.id)}
        {...touch}
      >
        {UI.buildVersionButton.name}
      </Button>,
    );
  }
  if (canApprove(version)) {
    actions.push(
      <Button
        key="approve"
        type="button"
        variant="filled"
        disabled={writePending}
        onClick={() => void writes.approveVersion(version.id)}
        {...touch}
      >
        {UI.approveMoveButton.name}
      </Button>,
    );
  }
  if (canReject(version)) {
    if (confirmReject) {
      actions.push(
        <Button
          key="confirm-reject"
          type="button"
          variant="light"
          color="red"
          disabled={writePending}
          onClick={() => {
            setConfirmReject(false);
            void writes.rejectVersion(version.id);
          }}
          {...touch}
        >
          {UI.confirmRejectButton.name}
        </Button>,
        <Button
          key="cancel-reject"
          type="button"
          variant="default"
          disabled={writePending}
          onClick={() => setConfirmReject(false)}
          {...touch}
        >
          {UI.cancelRejectButton.name}
        </Button>,
      );
    } else {
      actions.push(
        <Button
          key="reject"
          type="button"
          variant="outline"
          color="red"
          disabled={writePending}
          onClick={() => setConfirmReject(true)}
          {...touch}
        >
          {UI.rejectMoveButton.name}
        </Button>,
      );
    }
  }
  actions.push(
    <Button
      key="revise"
      type="button"
      variant={version.status === 'approved' ? 'filled' : 'default'}
      disabled={writePending || building}
      onClick={() => setReviseOpen(true)}
      {...touch}
    >
      {UI.reviseMoveButton.name}
    </Button>,
  );

  return (
    <Stack gap="lg">
      <EntityHeader
        title={move.name}
        boundedValues
        heading={
          <Title order={1} lineClamp={2} title={move.name} className={classes.title}>
            {move.name}
          </Title>
        }
        statusSlot={<MoveStatus version={version} />}
        metadata={
          <Stack gap={6}>
            <Group gap="sm" align="center" wrap="nowrap" miw={0}>
              <Code className={classes.key}>{move.key}</Code>
              <Text component="span" size="sm" c="dimmed" className={classes.nums}>
                {`v${version.versionNumber}`}
              </Text>
            </Group>
            <Group gap="lg" wrap="wrap" align="center">
              <CategoryText
                icon={MagnifyingGlassIcon}
                gap={6}
                classNames={{ root: classes.categoryRoot, label: classes.categoryLabel }}
              >
                {version.evidenceTypes.map((evidence) => EVIDENCE_LABELS[evidence]).join(' · ')}
              </CategoryText>
              <CategoryText icon={PaintBrushIcon} gap={6}>
                {CARRIES_LABELS[version.carries]}
              </CategoryText>
              <CategoryText icon={ShapesIcon} gap={6}>
                {FAMILY_LABELS[version.family]}
              </CategoryText>
            </Group>
          </Stack>
        }
        body={
          <FadeClamp label="intent" lines={2} maw="62ch" className={classes.wrapAnywhere}>
            {version.intent}
          </FadeClamp>
        }
        actions={actions}
        writePending={writePending}
      />

      <MoveActivityZone
        ref={activityRef}
        version={version}
        steps={live.steps}
        reconnecting={live.reconnecting}
        writePending={writePending}
        onRetry={() => void writes.retryBuild(version.id)}
        onRevise={() => setReviseOpen(true)}
      />

      <MovePreviewPlayer moveName={move.name} version={version} uses={uses} />
      <MoveSpecCard version={version} />
      <MoveChecklistCard version={version} />
      <MoveUsesCard
        version={version}
        uses={uses}
        writePending={writePending}
        onAddMoveUse={() => setAddUseOpen(true)}
        focusUseId={focusUseId}
        onFocused={clearFocusUse}
      />

      <ReviseMoveModal
        opened={reviseOpen}
        writePending={writePending}
        blocked={building}
        onStartRevision={startRevision}
        onClose={() => setReviseOpen(false)}
      />
      <AddMoveUseModal
        opened={addUseOpen}
        variants={version.variants}
        writePending={writePending}
        onCreate={createUse}
        onClose={() => setAddUseOpen(false)}
      />
    </Stack>
  );
}
