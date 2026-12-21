import { z } from 'zod';

export const moneySchema = z
  .object({
    currency: z.enum(['USDC', 'MYR', 'THB']),
    minor: z.string().regex(/^(0|[1-9]\d*)$/),
    exponent: z.number().int().min(0).max(6),
  })
  .strict();

export const dashboardSchema = z.object({
  environment: z.literal('simulation'),
  fixtureVersion: z.string(),
  observedAt: z.iso.datetime(),
  persona: z.object({
    name: z.string(),
    firstName: z.string(),
    initials: z.string(),
    residence: z.literal('MY'),
  }),
  trip: z.object({
    id: z.string(),
    city: z.string(),
    country: z.string(),
    durationDays: z.number().int(),
    status: z.literal('planning'),
    budget: moneySchema,
  }),
  wallet: z.object({
    available: moneySchema,
    reserved: moneySchema,
    pending: moneySchema,
    underRecovery: moneySchema,
    assetId: z.string(),
  }),
  sources: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      type: z.enum(['wallet', 'bank', 'card']),
      maskedRef: z.string(),
      balance: moneySchema,
      status: z.literal('fixture'),
    }),
  ),
  activity: z.array(
    z.object({
      id: z.string(),
      merchant: z.string(),
      description: z.string(),
      category: z.string(),
      amount: moneySchema,
      direction: z.enum(['in', 'out']),
      status: z.enum(['completed', 'pending', 'recovery']),
      date: z.iso.datetime(),
      initials: z.string(),
    }),
  ),
  integrations: z.object({
    ai: z.enum(['not_configured', 'configured']),
    t3: z.enum(['not_configured', 'configured']),
    aurora: z.literal('future_only'),
  }),
});

export type Money = z.infer<typeof moneySchema>;
export type Dashboard = z.infer<typeof dashboardSchema>;
export type SessionView = { id: string; csrfToken: string; expiresAt: string; generation: number };
