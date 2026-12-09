import type { ReactNode } from 'react';
import { Box, Card, Group, Stack, Text, Title, UnstyledButton } from '@mantine/core';
import { CaretDownIcon } from '@phosphor-icons/react';
import type { PlanEpisodeIdea, SeriesDetail } from '@aio/contract';
import { InfoTip, TID, UI } from '../../../../shared/ui';
import { ExpandableRow } from '../ExpandableRow';
import { planIdeas, showsProposedSlate } from '../../model/seriesDetailModel';
import classes from './SeriesPlanCard.module.css';

export interface SeriesPlanCardProps {
  series: SeriesDetail;
  /** The proposed-slate disclosure's state, owned by the page so it survives a re-render. */
  slateExpanded: boolean;
  onToggleSlate: () => void;
}

/**
 * One episode idea of the proposed slate (`TID.proposedIdeaRow`), one line at rest and expandable to
 * the full title and question by click, tap or `Enter` (`REQ-series-ui-008` S2): the question is
 * optional trailing text hidden below `sm` at rest, never lost.
 */
function IdeaRow({ idea }: { idea: PlanEpisodeIdea }): ReactNode {
  return (
    <ExpandableRow testId={TID.proposedIdeaRow} className={classes.ideaRow}>
      <Text component="span" fw={600} truncate className={classes.ideaTitle}>
        {idea.title}
      </Text>
      <Text component="span" size="sm" c="dimmed" truncate className={classes.ideaQuestion}>
        {idea.question}
      </Text>
    </ExpandableRow>
  );
}

/**
 * `Series plan` (`REQ-series-014` M1, `REQ-series-ui-006` S1/S3/S4).
 *
 * The premise and the viewer promise, then — before approval — the collapsible `Proposed slate` of
 * the plan's episode ideas. An approved plan shows its materialized episodes in `Planned episodes`
 * instead, so nothing is ever presented as planned before the server reports it (M2,
 * `REQ-series-ui-006` N1).
 *
 * The slate's toggle carries its own word and `aria-expanded`; collapsing hides the ideas without
 * removing them from the document, so a reader that expands again finds the same rows and their text
 * is still there for assistive technology to measure.
 */
export function SeriesPlanCard({
  series,
  slateExpanded,
  onToggleSlate,
}: SeriesPlanCardProps): ReactNode {
  const plan = series.plan;
  const ideas = planIdeas(series);
  const slate = plan !== null && showsProposedSlate(series);

  return (
    <Card
      component="section"
      id="series-plan"
      data-testid={TID.sectionCard}
      aria-labelledby="series-plan-heading"
      className={classes.anchor}
    >
      <Stack gap="md">
        <Group gap="xs" align="center" wrap="nowrap" miw={0}>
          <Title order={2} id="series-plan-heading">
            {UI.seriesPlanHeading.name}
          </Title>
          <InfoTip
            subject="the series plan"
            description="The premise, the viewer promise and the episode ideas the agent drafted. Approving the plan turns those ideas into planned episodes."
          />
        </Group>

        {plan ? (
          <>
            <Stack gap={4}>
              <Text size="sm" fw={600}>
                Premise
              </Text>
              <Text size="sm" className={classes.wrapAnywhere}>
                {plan.premise}
              </Text>
            </Stack>
            <Stack gap={4}>
              <Text size="sm" fw={600}>
                Viewer promise
              </Text>
              <Text size="sm" className={classes.wrapAnywhere}>
                {plan.promise}
              </Text>
            </Stack>
          </>
        ) : (
          <Text size="sm" c="dimmed">
            No plan yet
          </Text>
        )}

        {slate ? (
          <Stack gap="xs">
            <UnstyledButton
              type="button"
              onClick={onToggleSlate}
              aria-expanded={slateExpanded}
              className={classes.slateToggle}
            >
              <CaretDownIcon
                size={16}
                aria-hidden
                className={`${classes.slateCaret} ${slateExpanded ? classes.slateCaretOpen : ''}`}
              />
              <Text component="span" size="sm" fw={600}>
                {UI.proposedSlateToggle.name}
              </Text>
            </UnstyledButton>
            {/*
             * The named region and the list are two elements: a region that is itself the `<ol>`
             * gives its `<li>` rows a parent whose role is `region`, which axe reports as a
             * `listitem` with no list parent. The wrapper carries the registered name and the
             * visible/hidden state; the `<ol>` inside keeps the list semantics.
             */}
            <Box
              role="region"
              aria-label={UI.proposedSlate.name}
              hidden={!slateExpanded}
              className={classes.ideasRegion}
            >
              <Stack component="ol" gap={0} className={classes.ideas}>
                {ideas.map((idea) => (
                  <IdeaRow key={`${idea.order}-${idea.title}`} idea={idea} />
                ))}
              </Stack>
            </Box>
          </Stack>
        ) : null}
      </Stack>
    </Card>
  );
}
