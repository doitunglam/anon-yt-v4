import type {
  ChecklistItemResult,
  PlanEpisodeIdea,
  SeriesPlan,
  SeriesPlanDraftInput,
  SeriesPlanReviewInput,
  SeriesPlanReviseInput,
  SeriesPlanTaskName,
  SeriesPlannerModelPort,
} from './ports.js';

export interface FakeSeriesPlannerModelOptions {
  failRound1?: boolean;
  alwaysFailChecklist?: boolean;
  failTaskOnce?: SeriesPlanTaskName;
  failErrorMessage?: string;
}

const EPISODE_ANGLES = [
  {
    suffix: 'The Hidden Mechanism',
    demand: 'High viewer curiosity around overlooked structural drivers',
    surprise: 'The headline metric hides the real leverage point',
    cost: 'Low — public documents and clean comparison charts',
  },
  {
    suffix: 'Follow the Numbers',
    demand: 'Viewers search for concrete numerical walkthroughs',
    surprise: 'A single footnote reverses the surface-level narrative',
    cost: 'Medium — spreadsheet breakdown and annotated callouts',
  },
  {
    suffix: 'Incentives Behind the Curtain',
    demand: 'Strong interest in why decision-makers act against expectations',
    surprise: 'Short-term compensation targets drive long-term risk',
    cost: 'Low — timeline graphic and primary quote excerpts',
  },
  {
    suffix: 'When the Stress Test Hits',
    demand: 'Audience wants to know what breaks under pressure',
    surprise: 'Second-order contagion matters more than the initial shock',
    cost: 'Medium — scenario diagram and historical parallel',
  },
  {
    suffix: 'The Playbook Going Forward',
    demand: 'Viewers look for an actionable checklist to spot this early',
    surprise: 'Three simple red flags catch most cases ahead of time',
    cost: 'Low — summary scorecard and closing framework',
  },
] as const;

export class FakeSeriesPlannerModel implements SeriesPlannerModelPort {
  private failedOnceTriggered = false;

  constructor(private readonly options: FakeSeriesPlannerModelOptions = {}) {}

  private maybeFailTask(taskName: SeriesPlanTaskName): void {
    if (this.options.failTaskOnce === taskName && !this.failedOnceTriggered) {
      this.failedOnceTriggered = true;
      throw new Error(this.options.failErrorMessage ?? `Simulated failure in ${taskName}`);
    }
  }

  async draftPlan(input: SeriesPlanDraftInput): Promise<SeriesPlan> {
    this.maybeFailTask('series.plan.draft');

    const focus = input.topic.trim() || input.title.trim();
    const lockedTitles = new Set(input.lockedEpisodes.map((ep) => ep.title.trim().toLowerCase()));
    const customFieldNote = Object.entries(input.customFields)
      .map(([k, v]) => `${k}=${v}`)
      .join(', ');

    const premiseParts = [
      `An investigative ${input.episodeCount}-episode series on "${input.title}" examining ${focus}.`,
    ];
    if (input.mode === 'rework' && input.ownerNotes?.trim()) {
      premiseParts.push(`Reworked per owner direction: ${input.ownerNotes.trim()}.`);
    }
    if (customFieldNote.length > 0) {
      premiseParts.push(`Tailored context: ${customFieldNote}.`);
    }

    const promise = `Viewers come away from "${input.title}" with a clear, evidence-backed mental model of ${focus} and how to evaluate it themselves.`;

    const episodes: PlanEpisodeIdea[] = [];
    for (let idx = 0; idx < input.episodeCount; idx += 1) {
      const order = idx + 1;
      const angle = EPISODE_ANGLES[idx % EPISODE_ANGLES.length]!;
      let epTitle = `${input.title} #${order}: ${angle.suffix}`;
      if (lockedTitles.has(epTitle.toLowerCase())) {
        epTitle = `${epTitle} (Fresh Angle ${order})`;
      }

      episodes.push({
        order,
        title: epTitle,
        question: `Episode ${order}: What does "${angle.suffix}" reveal about ${focus}?`,
        pitch: `Unpacks ${focus} through the lens of ${angle.suffix.toLowerCase()} with concrete examples and clear takeaways.`,
        demand: angle.demand,
        surprise: angle.surprise,
        cost: angle.cost,
      });
    }

    return {
      premise: premiseParts.join(' '),
      promise,
      episodes,
    };
  }

  async reviewPlan(input: SeriesPlanReviewInput): Promise<ChecklistItemResult[]> {
    this.maybeFailTask('series.plan.review');

    const shouldFailRound1 = this.options.failRound1 ?? true;

    return input.checklist.map((criterion, index) => {
      if (this.options.alwaysFailChecklist) {
        return {
          criterion,
          passed: false,
          note: `Round ${input.round}: criterion still needs revision`,
        };
      }

      if (input.measureProblems.length > 0 && index === 0) {
        return {
          criterion,
          passed: false,
          note: input.measureProblems.join('; '),
        };
      }

      if (shouldFailRound1 && input.round === 1 && index === 0) {
        return {
          criterion,
          passed: false,
          note: 'Sharpen premise specificity and tighten alignment with the channel brief',
        };
      }

      return {
        criterion,
        passed: true,
        note: `Verified on round ${input.round}`,
      };
    });
  }

  async revisePlan(input: SeriesPlanReviseInput): Promise<SeriesPlan> {
    this.maybeFailTask('series.plan.revise');

    const lockedTitles = new Set(input.lockedEpisodes.map((ep) => ep.title.trim().toLowerCase()));
    const refinedPremise = input.plan.premise.includes('[Refined')
      ? input.plan.premise
      : `${input.plan.premise} [Refined in round ${input.round} for sharper viewer focus]`;

    const episodes: PlanEpisodeIdea[] = [];
    for (let idx = 0; idx < input.episodeCount; idx += 1) {
      const order = idx + 1;
      const existing = input.plan.episodes[idx];
      const angle = EPISODE_ANGLES[idx % EPISODE_ANGLES.length]!;
      let title = existing?.title.trim() || `Episode ${order}: ${angle.suffix}`;
      if (lockedTitles.has(title.toLowerCase())) {
        title = `${title} (Revised ${order})`;
      }

      episodes.push({
        order,
        title,
        question: existing?.question.trim() || `What makes episode ${order} essential?`,
        pitch: existing?.pitch.trim() || `Focused breakdown for episode ${order}.`,
        demand: existing?.demand ?? angle.demand,
        surprise: existing?.surprise ?? angle.surprise,
        cost: existing?.cost ?? angle.cost,
      });
    }

    return {
      premise: refinedPremise,
      promise: input.plan.promise.trim() || 'Clear, actionable viewer takeaway.',
      episodes,
    };
  }
}
