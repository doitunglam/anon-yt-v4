import { ORPCError } from '@orpc/nest';
import { call } from '@orpc/server';
import { describe, expect, it, vi } from 'vitest';
import type { SeriesService } from '../application/series.service.js';
import {
  InvalidSeriesInputError,
  SeriesNotFoundError,
  SeriesPlanConflictError,
  SeriesPlanNotReadyError,
} from '../domain/series.js';
import { SeriesController } from './series.controller.js';

describe('SeriesController', () => {
  it('[REQ-series-001.S2][REQ-series-001.S4] maps SeriesNotFoundError to NOT_FOUND and InvalidSeriesInputError to BAD_REQUEST', async () => {
    const mockService = {
      getSeries: vi.fn(async () => {
        throw new SeriesNotFoundError('ser_missing');
      }),
      updateSeries: vi.fn(async () => {
        throw new InvalidSeriesInputError('Title cannot be empty');
      }),
    } as unknown as SeriesService;

    const controller = new SeriesController(mockService);

    await expect(call(controller.get(), { seriesId: 'ser_missing' })).rejects.toSatisfy(
      (err: unknown) => err instanceof ORPCError && err.code === 'NOT_FOUND',
    );

    await expect(
      call(controller.update(), { seriesId: 'ser_1', title: 'Valid' }),
    ).rejects.toSatisfy((err: unknown) => err instanceof ORPCError && err.code === 'BAD_REQUEST');
  });

  it('[REQ-series-003.S1] maps SeriesPlanNotReadyError to BAD_REQUEST with refusal message and SeriesPlanConflictError to CONFLICT', async () => {
    const mockService = {
      startPlan: vi.fn(async () => {
        throw new SeriesPlanNotReadyError('No outputs');
      }),
      retryPlanTask: vi.fn(async () => {
        throw new SeriesPlanConflictError('Series is not in failed state');
      }),
    } as unknown as SeriesService;

    const controller = new SeriesController(mockService);

    await expect(call(controller.startPlan(), { seriesId: 'ser_1' })).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ORPCError && err.code === 'BAD_REQUEST' && err.message.includes('No outputs'),
    );

    await expect(call(controller.retryPlanTask(), { seriesId: 'ser_1' })).rejects.toSatisfy(
      (err: unknown) => err instanceof ORPCError && err.code === 'CONFLICT',
    );
  });
});
