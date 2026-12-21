import { z } from 'zod';
export const assistantPromptVersion = 'atlaspay-assistant-3' as const;
export function assistantConfig(env: NodeJS.ProcessEnv = process.env) {
  return z
    .object({
      ANTHROPIC_API_KEY: z.string().min(1).optional(),
      AI_MODEL_ID: z
        .string()
        .regex(/^claude-[a-zA-Z0-9][a-zA-Z0-9._:-]{0,112}$/)
        .default('claude-sonnet-5-5'),
      AI_SESSION_DAILY_LIMIT: z.coerce.number().int().min(1).max(100).default(20),
      AI_GLOBAL_DAILY_LIMIT: z.coerce.number().int().min(1).max(1000).default(100),
      AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(512).max(4096).default(2048),
    })
    .parse({
      ...env,
      ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY || env.CLAUDE_API_KEY || undefined,
      AI_MODEL_ID: env.AI_MODEL_ID || undefined,
    });
}
