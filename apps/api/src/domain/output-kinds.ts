import type {
  FieldDefinition,
  OutputKindId,
  OutputKindMetadata,
  OutputPlan,
  OutputTypeInput,
  PlanValidation,
  ReviewMap,
  StepMetadata,
} from '@aio/contract';

export function listStepsMetadata(): StepMetadata[] {
  throw new Error('NotImplemented');
}

export function listOutputKindsMetadata(): OutputKindMetadata[] {
  throw new Error('NotImplemented');
}

export function getOutputKindMetadata(_kind: OutputKindId): OutputKindMetadata {
  throw new Error('NotImplemented');
}

export function assertOutputTypesMatchSteps(_types: OutputTypeInput[]): void {
  throw new Error('NotImplemented');
}

export function validateOutputPlan(
  _plan: OutputPlan,
  _fieldDefinitions: readonly FieldDefinition[] = [],
): PlanValidation {
  throw new Error('NotImplemented');
}

export function deriveReviewMap(_plan: OutputPlan): ReviewMap {
  throw new Error('NotImplemented');
}
