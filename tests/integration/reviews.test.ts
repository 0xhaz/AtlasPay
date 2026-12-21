import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../../apps/api/src/app.ts';
import { createPool } from '../../apps/api/src/db.ts';
import { readConfig } from '../../apps/api/src/config.ts';
import { advanceClock, reserveFunds, resetSession } from '../../apps/api/src/financial-store.ts';
import { quantity } from '../../packages/domain/quantities.ts';
import { reviewResponseSchema, type Review } from '../../packages/contracts/review.ts';
import { merchantQr, personalQr, sealQr, field } from '../../packages/fixtures/qr.ts';

test('owned QR reviews block unsupported input and bind one simulation approval without money movement', async (t) => {
  const pool = createPool(),
    app = await buildApp(pool, { logger: false }),
    ids: string[] = [];
  t.after(async () => {
    for (const id of ids) await pool.query('DELETE FROM demo_sessions WHERE id=$1', [id]);
    await app.close();
  });
  async function enter() {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/demo/sessions',
      headers: { origin: readConfig().WEB_ORIGIN },
      payload: {},
    });
    assert.equal(res.statusCode, 201);
    const session = res.json();
    ids.push(session.id);
    return { session, cookies: { atlaspay_demo: res.cookies[0].value } };
  }
  const a = await enter(),
    b = await enter();
  const scope = { sessionId: a.session.id, generation: 1, environment: 'simulation' as const };
  const headers = { origin: readConfig().WEB_ORIGIN, 'x-csrf-token': a.session.csrfToken };
  const post = (url: string, body: object) =>
    app.inject({
      method: 'POST',
      url,
      cookies: a.cookies,
      headers,
      payload: { generation: 1, key: randomUUID(), ...body },
    });
  const assess = async (qr = merchantQr, extra: object = {}) => {
    const res = await post('/v1/reviews', { qr, ...extra });
    assert.equal(res.statusCode, 200, res.body);
    return reviewResponseSchema.parse(res.json()).review!;
  };
  const confirm = (r: Review, extra: object = {}) =>
    post('/v1/reviews/confirm', {
      reviewRef: r.id,
      intentVersion: r.intent!.version,
      quoteRef: r.quotes[0].id,
      routeDigest: r.quotes[0].routeDigest,
      nonce: r.nonce,
      confirmSimulation: true,
      ...extra,
    });
  const counts = async () => {
    const r = await pool.query(
      'SELECT (SELECT count(*) FROM journal_entries WHERE session_id=$1) AS journal,(SELECT count(*) FROM reservations WHERE session_id=$1) AS holds,(SELECT count(*) FROM payment_attempts WHERE session_id=$1) AS attempts,(SELECT count(*) FROM outbox_events WHERE session_id=$1) AS outbox',
      [a.session.id],
    );
    return r.rows[0];
  };
  const before = await counts();
  await t.test('authentication, origin, CSRF, strict body and bounded imports', async () => {
    assert.equal(
      (await app.inject({ method: 'POST', url: '/v1/reviews', payload: {} })).statusCode,
      401,
    );
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/reviews',
          cookies: a.cookies,
          payload: { qr: merchantQr },
        })
      ).statusCode,
      403,
    );
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/reviews',
          cookies: a.cookies,
          headers: { ...headers, origin: 'https://untrusted.invalid' },
          payload: {},
        })
      ).statusCode,
      403,
    );
    assert.equal((await post('/v1/reviews', { qr: merchantQr, amount: '1' })).statusCode, 400);
    assert.equal((await post('/v1/reviews', { qr: 'x'.repeat(1025) })).statusCode, 400);
    assert.equal((await post('/v1/reviews', { qr: merchantQr, generation: 2 })).statusCode, 409);
  });
  await t.test(
    'personal, malformed, unknown biller and altered fixture amount never produce routes',
    async () => {
      for (const qr of [
        personalQr,
        'https://example.invalid/pay',
        sealQr(
          merchantQr.slice(0, -8).replace('000000000000000', '000000000000001') +
            field('59', 'SPOOFED MERCHANT'),
        ),
        sealQr(merchantQr.slice(0, -8).replace('1500.00', '1600.00')),
      ]) {
        const review = await assess(qr);
        assert.equal(review.quotes.length, 0);
        assert.equal(review.intent, null);
        assert.notEqual(review.assessment.eligibility, 'ELIGIBLE');
      }
      assert.deepEqual(await counts(), before);
    },
  );
  let supported: Review;
  await t.test(
    'complete total costs, immutable snapshots, idempotent assessment and owner isolation',
    async () => {
      const key = randomUUID();
      supported = await assess(merchantQr, { key });
      const replay = await assess(merchantQr, { key });
      assert.deepEqual(replay, supported);
      assert.equal(supported.quotes.length, 2);
      assert.equal(supported.quotes[0].totalSourceDebit.atomic, '45000000');
      assert.equal(supported.quotes[1].totalSourceDebit.atomic, '45750000');
      assert.equal(supported.assessment.parserStatus, 'VALID');
      assert.equal(supported.policy, 'NOT_CHECKED');
      assert.equal(supported.quotes[0].executable, false);
      assert.equal((await post('/v1/reviews', { qr: personalQr, key })).statusCode, 409);
      assert.equal(
        (await app.inject({ url: '/v1/reviews/latest', cookies: b.cookies })).json().review,
        null,
      );
      const foreignReview = await app.inject({
        method: 'POST',
        url: '/v1/reviews/confirm',
        cookies: b.cookies,
        headers: { origin: readConfig().WEB_ORIGIN, 'x-csrf-token': b.session.csrfToken },
        payload: {
          generation: 1,
          key: randomUUID(),
          reviewRef: supported.id,
          intentVersion: 1,
          quoteRef: supported.quotes[0].id,
          routeDigest: supported.quotes[0].routeDigest,
          nonce: supported.nonce,
          confirmSimulation: true,
        },
      });
      assert.equal(foreignReview.statusCode, 409);
      await assert.rejects(
        pool.query(
          "UPDATE route_quotes SET snapshot=jsonb_set(snapshot,'{totalSourceDebit,atomic}','\"1\"') WHERE session_id=$1 AND id=$2",
          [a.session.id, supported.quotes[0].id],
        ),
        /immutable/,
      );
      await assert.rejects(
        pool.query(
          "UPDATE qr_reviews SET snapshot=jsonb_set(snapshot,'{nonce}','\"forged\"') WHERE session_id=$1 AND id=$2",
          [a.session.id, supported.id],
        ),
        /immutable/,
      );
    },
  );
  await t.test('changed digest, nonce, version, quote and explicit consent rejected', async () => {
    for (const patch of [
      { routeDigest: `sha256:${'f'.repeat(64)}` },
      { nonce: 'invalid_nonce_123456' },
      { intentVersion: 2 },
      { quoteRef: 'quote_missing' },
    ])
      assert.equal((await confirm(supported, patch)).statusCode, 409);
    assert.equal((await confirm(supported, { confirmSimulation: false })).statusCode, 400);
  });
  await t.test('repricing supersedes nonce and increments intent version', async () => {
    const fresh = await assess(merchantQr, { replacesReviewRef: supported.id });
    assert.equal(fresh.intent!.id, supported.intent!.id);
    assert.equal(fresh.intent!.version, 2);
    assert.notEqual(fresh.nonce, supported.nonce);
    assert.equal((await confirm(supported)).statusCode, 409);
    supported = fresh;
  });
  await t.test('confirmation is atomic, replayable, one-use and survives API reads', async () => {
    const key = randomUUID();
    const results = await Promise.all([confirm(supported, { key }), confirm(supported, { key })]);
    assert.ok(results.every((r) => r.statusCode === 200));
    assert.deepEqual(results[0].json().approval, results[1].json().approval);
    assert.deepEqual(results[0].json().review, results[1].json().review);
    const approval = results[0].json().approval;
    assert.equal(approval.authority, 'SIMULATION_ONLY');
    assert.equal(approval.consumedAt, null);
    assert.equal((await confirm(supported)).statusCode, 409);
    assert.equal(
      (await app.inject({ url: '/v1/reviews/latest', cookies: a.cookies })).json().approval.id,
      approval.id,
    );
    assert.equal(
      (
        await pool.query('SELECT count(*) FROM simulation_approvals WHERE session_id=$1', [
          a.session.id,
        ])
      ).rows[0].count,
      '1',
    );
    assert.deepEqual(await counts(), before);
  });
  await t.test(
    'expired review cannot approve, including after saved-state restoration',
    async () => {
      const expiring = await assess();
      await advanceClock(pool, scope, 121, randomUUID());
      const latest = (await app.inject({ url: '/v1/reviews/latest', cookies: a.cookies })).json();
      assert.ok(latest.serverTime >= expiring.expiresAt);
      assert.equal((await confirm(expiring)).json().error.code, 'QUOTE_EXPIRED');
      assert.deepEqual(await counts(), before);
    },
  );
  await t.test(
    'changed funds filter routes and block confirmation with no reservation side effect',
    async () => {
      const review = await assess();
      await reserveFunds(pool, scope, {
        key: randomUUID(),
        accountRef: 'source_wallet',
        amount: quantity('fixture:usdc', '400000000'),
      });
      assert.equal((await confirm(review)).json().error.code, 'INSUFFICIENT_AVAILABLE_FUNDS');
      const filtered = await assess();
      assert.equal(filtered.quotes.length, 0);
      assert.equal(filtered.reason, 'INSUFFICIENT_AVAILABLE_FUNDS');
    },
  );
  await t.test('reset invalidates old reviews, clears latest and rotates CSRF', async () => {
    const old = await assess();
    await resetSession(pool, a.session.id, 1);
    assert.equal((await post('/v1/reviews/confirm', { reviewRef: old.id })).statusCode, 403);
    const current = (await app.inject({ url: '/v1/demo/session', cookies: a.cookies })).json();
    const stale = await app.inject({
      method: 'POST',
      url: '/v1/reviews',
      cookies: a.cookies,
      headers: { ...headers, 'x-csrf-token': current.csrfToken },
      payload: { generation: 1, key: randomUUID(), qr: merchantQr },
    });
    assert.equal(stale.statusCode, 409);
    assert.equal(stale.json().error.code, 'STALE_GENERATION');
    assert.equal(
      (await app.inject({ url: '/v1/reviews/latest', cookies: a.cookies })).json().review,
      null,
    );
  });
});
