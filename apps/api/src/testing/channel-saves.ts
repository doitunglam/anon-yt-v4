import type {
  ChannelDetail,
  FieldDefinition,
  OutputPlan,
  SetFieldDefinitionsInput,
  UpdateOutputPlanInput,
} from '@aio/contract';
import type { ChannelsService } from '../application/channels.service.js';

/**
 * Whole-collection saves as the web makes them (REQ-channel-022 M1/M3, REQ-channel-023 M1/M3):
 * `basePlan` / `baseDefinitions` are required, so a test that does not name one saves on the
 * state as read just before the call (a tab that has the latest state).
 */
export type PlanSave = Omit<UpdateOutputPlanInput, 'basePlan'> & { basePlan?: OutputPlan };
export type DefinitionsSave = Omit<SetFieldDefinitionsInput, 'baseDefinitions'> & {
  baseDefinitions?: FieldDefinition[];
};

export async function savePlan(service: ChannelsService, input: PlanSave): Promise<ChannelDetail> {
  const basePlan =
    input.basePlan ?? (await service.getChannel({ channelId: input.channelId })).outputPlan;
  return service.updateOutputPlan({ ...input, basePlan });
}

export async function saveDefinitions(
  service: ChannelsService,
  input: DefinitionsSave,
): Promise<ChannelDetail> {
  const baseDefinitions =
    input.baseDefinitions ??
    (await service.getChannel({ channelId: input.channelId })).fieldDefinitions.filter(
      (d) => d.level === input.level,
    );
  return service.setFieldDefinitions({ ...input, baseDefinitions });
}
