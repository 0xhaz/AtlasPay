import { z } from 'zod';
import {
  balanceSchema,
  fundingAccountSchema,
  scopeSchema,
  sessionSchema,
  tripSchema,
} from './core.ts';
import { dashboardSchema } from './index.ts';

export const workspaceSchema = z
  .object({
    ...scopeSchema.shape,
    fixtureVersion: z.string().min(1),
    logicalTime: z.iso.datetime({ precision: 3 }),
    readAt: z.iso.datetime({ precision: 3 }),
    session: sessionSchema,
    persona: dashboardSchema.shape.persona,
    trip: tripSchema.nullable(),
    sources: z.array(fundingAccountSchema),
    balances: z.array(balanceSchema),
    activity: dashboardSchema.shape.activity,
    activityOrigin: z.literal('test_fixture'),
    integrations: dashboardSchema.shape.integrations,
  })
  .strict()
  .superRefine((workspace, ctx) => {
    if (
      workspace.session.id !== workspace.sessionId ||
      workspace.session.generation !== workspace.generation
    )
      ctx.addIssue({ code: 'custom', message: 'Session and workspace scope mismatch.' });
    const children = [
      ...workspace.sources,
      ...workspace.balances,
      ...(workspace.trip ? [workspace.trip] : []),
    ];
    if (
      children.some(
        (item) =>
          item.sessionId !== workspace.sessionId ||
          item.generation !== workspace.generation ||
          item.fixtureVersion !== workspace.fixtureVersion,
      )
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Workspace snapshots must share owner, generation and fixture version.',
      });
    if (
      new Set(workspace.sources.map((item) => item.id)).size !== workspace.sources.length ||
      new Set(workspace.balances.map((item) => item.accountRef)).size !== workspace.balances.length
    )
      ctx.addIssue({ code: 'custom', message: 'Duplicate funding or balance references.' });
    if (
      workspace.sources.length !== workspace.balances.length ||
      workspace.sources.some(
        (source) =>
          !workspace.balances.some(
            (balance) => balance.accountRef === source.id && balance.assetId === source.assetId,
          ),
      )
    )
      ctx.addIssue({ code: 'custom', message: 'Every source must have its own matching balance.' });
  });
export type Workspace = z.infer<typeof workspaceSchema>;
