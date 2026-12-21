import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { readConfig } from '../../apps/api/src/config.ts';
import { merchantQr, personalQr } from '../fixtures/qr.ts';
import { reviewResponseSchema } from '../contracts/review.ts';
export async function simulationPersona(app: FastifyInstance) {
  const entry = await app.inject({
    method: 'POST',
    url: '/v1/demo/sessions',
    headers: { origin: readConfig().WEB_ORIGIN },
    payload: {},
  });
  assert.equal(entry.statusCode, 201, entry.body);
  const session = entry.json();
  const cookies = { atlaspay_demo: entry.cookies[0].value };
  const headers = { origin: readConfig().WEB_ORIGIN, 'x-csrf-token': session.csrfToken };
  const scope = {
    sessionId: session.id,
    generation: session.generation,
    environment: 'simulation' as const,
  };
  const post = (url: string, body: object) =>
    app.inject({
      method: 'POST',
      url,
      cookies,
      headers,
      payload: { generation: session.generation, key: randomUUID(), ...body },
    });
  async function prepare(personal = false) {
    const res = await post('/v1/reviews', { qr: personal ? personalQr : merchantQr });
    assert.equal(res.statusCode, 200, res.body);
    const review = reviewResponseSchema.parse(res.json()).review!;
    if (personal) return { review, approval: null };
    const selected = review.quotes[0];
    const approved = await post('/v1/reviews/confirm', {
      reviewRef: review.id,
      intentVersion: review.intent!.version,
      quoteRef: selected.id,
      routeDigest: selected.routeDigest,
      nonce: review.nonce,
      confirmSimulation: true,
    });
    assert.equal(approved.statusCode, 200, approved.body);
    return { review, approval: reviewResponseSchema.parse(approved.json()).approval };
  }
  return { session, cookies, headers, scope, post, prepare };
}
