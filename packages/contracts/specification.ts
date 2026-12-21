import { privateCheckRequestSchema, privateCheckSchema, privacyStateSchema } from './privacy.ts';
import { z } from 'zod';
import * as core from './core.ts';
import { dashboardSchema } from './index.ts';
import {
  reviewSchema,
  reviewResponseSchema,
  assessRequestSchema,
  confirmRequestSchema,
} from './review.ts';
import {
  simulationStartSchema,
  simulationDetailSchema,
  simulationListSchema,
} from './simulation.ts';
import {
  agentStartSchema,
  assistantStateSchema,
  assistantRunSchema,
  preferencesSchema,
  preferenceProposalSchema,
  applyPreferenceSchema,
} from './assistant.ts';
import { workspaceSchema } from './workspace.ts';

export const contractCatalog = {
  PrivateCheckRequest: privateCheckRequestSchema,
  PrivateCheck: privateCheckSchema,
  PrivacyState: privacyStateSchema,
  AgentStart: agentStartSchema,
  AssistantState: assistantStateSchema,
  AssistantRun: assistantRunSchema,
  Preferences: preferencesSchema,
  PreferenceProposal: preferenceProposalSchema,
  ApplyPreference: applyPreferenceSchema,
  SimulationStart: simulationStartSchema,
  SimulationDetail: simulationDetailSchema,
  SimulationList: simulationListSchema,
  Session: core.sessionSchema,
  Scope: core.scopeSchema,
  FiatMoney: core.fiatMoneySchema,
  TokenMoney: core.tokenMoneySchema,
  Quantity: core.quantitySchema,
  Evidence: core.evidenceSchema,
  Trip: core.tripSchema,
  FundingAccount: core.fundingAccountSchema,
  Balance: core.balanceSchema,
  MerchantAssessment: core.assessmentSchema,
  PaymentIntent: core.intentSchema,
  RouteQuote: core.quoteSchema,
  SimulationApproval: core.approvalSchema,
  PaymentAttempt: core.attemptSchema,
  RecoveryCase: core.recoverySchema,
  AgentReport: core.agentReportSchema,
  ScenarioDefinition: core.scenarioDefinitionSchema,
  BalancesResponse: core.balancesResponseSchema,
  ScenariosResponse: core.scenariosResponseSchema,
  Dashboard: dashboardSchema,
  Workspace: workspaceSchema,
  Review: reviewSchema,
  ReviewResponse: reviewResponseSchema,
  AssessRequest: assessRequestSchema,
  ConfirmRequest: confirmRequestSchema,
};
export function openApiDocument() {
  const components = Object.fromEntries(
    Object.entries(contractCatalog).map(([name, schema]) => {
      const exported = z.toJSONSchema(schema, { target: 'draft-2020-12' });
      delete exported.$schema;
      return [name, exported];
    }),
  );
  const response = (schema: string) => ({
    description: 'Owned simulation data',
    content: { 'application/json': { schema: { $ref: `#/components/schemas/${schema}` } } },
  });
  return {
    openapi: '3.1.0',
    info: {
      title: 'AtlasPay local simulation API',
      version: '0.6.0',
      description:
        'Read endpoints and owned QR review mutations. Confirm records simulation-only review approval. Isolated simulator scenarios consume approvals using labeled policy doubles; ordinary financial execution is unavailable. Legacy financial scenario fixtures remain unparsed plans. No real T3 or AI response is represented by a fixture.',
    },
    servers: [{ url: 'http://localhost:3100/api' }],
    security: [{ DemoSession: [] }],
    paths: {
      '/v1/assistant': { get: { responses: { 200: response('AssistantState') } } },
      '/v1/assistant/runs': {
        post: {
          parameters: [
            { in: 'header', name: 'X-CSRF-Token', required: true, schema: { type: 'string' } },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/AgentStart' } },
            },
          },
          responses: {
            200: response('AssistantRun'),
            409: { description: 'Context/state conflict' },
            429: { description: 'Daily call cap reached' },
          },
        },
      },
      '/v1/preferences/apply': {
        post: {
          parameters: [
            { in: 'header', name: 'X-CSRF-Token', required: true, schema: { type: 'string' } },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ApplyPreference' } },
            },
          },
          responses: {
            200: response('Preferences'),
            409: { description: 'Proposal or preference version changed' },
          },
        },
      },
      '/v1/simulations': { get: { responses: { 200: response('SimulationList') } } },
      '/v1/simulations/{id}': {
        get: {
          parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
          responses: {
            200: response('SimulationDetail'),
            404: { description: 'Owned simulation not found' },
          },
        },
      },
      '/v1/simulations/scenarios': {
        post: {
          parameters: [
            { in: 'header', name: 'X-CSRF-Token', required: true, schema: { type: 'string' } },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SimulationStart' } },
            },
          },
          responses: {
            200: response('SimulationDetail'),
            409: { description: 'Stale, used, changed or already tracked obligation' },
          },
        },
      },
      '/v1/demo/session': { get: { responses: { 200: response('Session') } } },
      '/v1/dashboard': { get: { responses: { 200: response('Dashboard') } } },
      '/v1/balances': { get: { responses: { 200: response('BalancesResponse') } } },
      '/v1/workspace': { get: { responses: { 200: response('Workspace') } } },
      '/v1/reviews/latest': { get: { responses: { 200: response('ReviewResponse') } } },
      '/v1/reviews': {
        post: {
          parameters: [
            { in: 'header', name: 'X-CSRF-Token', required: true, schema: { type: 'string' } },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/AssessRequest' } },
            },
          },
          responses: {
            200: response('ReviewResponse'),
            409: { description: 'Review state conflict' },
          },
        },
      },
      '/v1/reviews/confirm': {
        post: {
          parameters: [
            { in: 'header', name: 'X-CSRF-Token', required: true, schema: { type: 'string' } },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/ConfirmRequest' } },
            },
          },
          responses: {
            200: response('ReviewResponse'),
            409: { description: 'Expired, changed, used or superseded review' },
          },
        },
      },
      '/v1/demo/scenarios': { get: { responses: { 200: response('ScenariosResponse') } } },
    },
    components: {
      securitySchemes: { DemoSession: { type: 'apiKey', in: 'cookie', name: 'atlaspay_demo' } },
      schemas: components,
    },
  };
}
