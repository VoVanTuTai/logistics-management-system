import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { UnauthorizedException } from '@nestjs/common';

import {
  AuthService,
  SESSION_REVOKE_REASON_DAILY_EXPIRED,
  SESSION_REVOKE_REASON_REPLACED,
  capExpiryToVietnamDay,
  getEndOfVietnamDay,
  getVietnamDateKey,
  isDifferentVietnamDay,
} from './auth.service';
import type { AuthSession } from '../../domain/entities/auth-session.entity';
import { HashService } from '../../infrastructure/security/hash.service';
import { OpaqueTokenService } from '../../infrastructure/security/opaque-token.service';

function createInMemorySessionFixture() {
  const hashService = new HashService();
  const validPasswordHash = hashService.digest('Ops@2026');
  const sessions: AuthSession[] = [];
  let seq = 1;

  const mockUser = {
    id: 'usr_ops_01',
    username: '20000101',
    passwordHash: validPasswordHash,
    displayName: 'OPS Hub 003P001',
    phone: '0909000001',
    email: 'ops@nexus.vn',
    roles: ['OPS'],
    hubCodes: ['003P001'],
    status: 'ACTIVE' as const,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const userAccountRepository = {
    findByUsername: async (u: string) => (u === mockUser.username ? mockUser : null),
    findById: async (id: string) => (id === mockUser.id ? mockUser : null),
  } as never;

  const authSessionRepository = {
    create: async (input: {
      userId: string;
      accessTokenHash: string;
      refreshTokenHash: string;
      issuedAt: Date;
      accessTokenExpiresAt: Date;
      refreshTokenExpiresAt: Date;
    }): Promise<AuthSession> => {
      const now = new Date();
      const record: AuthSession = {
        id: `sess_${seq++}`,
        userId: input.userId,
        accessTokenHash: input.accessTokenHash,
        refreshTokenHash: input.refreshTokenHash,
        status: 'ACTIVE',
        issuedAt: input.issuedAt,
        accessTokenExpiresAt: input.accessTokenExpiresAt,
        refreshTokenExpiresAt: input.refreshTokenExpiresAt,
        lastUsedAt: null,
        revokedAt: null,
        revokeReason: null,
        createdAt: now,
        updatedAt: now,
      };
      sessions.push(record);
      return record;
    },
    findByAccessTokenHash: async (hash: string) =>
      sessions.find((s) => s.accessTokenHash === hash) ?? null,
    findByRefreshTokenHash: async (hash: string) =>
      sessions.find((s) => s.refreshTokenHash === hash) ?? null,
    findActiveByAccessTokenHash: async (hash: string) =>
      sessions.find((s) => s.accessTokenHash === hash && s.status === 'ACTIVE') ?? null,
    findActiveByRefreshTokenHash: async (hash: string) =>
      sessions.find((s) => s.refreshTokenHash === hash && s.status === 'ACTIVE') ?? null,
    touch: async (id: string, nextAccessTokenExpiresAt?: Date) => {
      const target = sessions.find((s) => s.id === id);
      if (!target) throw new Error('Session not found');
      target.lastUsedAt = new Date();
      if (nextAccessTokenExpiresAt) {
        target.accessTokenExpiresAt = nextAccessTokenExpiresAt;
      }
      target.updatedAt = new Date();
      return target;
    },
    rotateTokens: async (
      id: string,
      input: {
        accessTokenHash: string;
        refreshTokenHash: string;
        accessTokenExpiresAt: Date;
        refreshTokenExpiresAt: Date;
      },
    ) => {
      const target = sessions.find((s) => s.id === id);
      if (!target) throw new Error('Session not found');
      target.accessTokenHash = input.accessTokenHash;
      target.refreshTokenHash = input.refreshTokenHash;
      target.accessTokenExpiresAt = input.accessTokenExpiresAt;
      target.refreshTokenExpiresAt = input.refreshTokenExpiresAt;
      target.lastUsedAt = new Date();
      target.updatedAt = new Date();
      return target;
    },
    revoke: async (id: string, reason?: string | null) => {
      const target = sessions.find((s) => s.id === id);
      if (!target) throw new Error('Session not found');
      target.status = 'REVOKED';
      target.revokedAt = new Date();
      target.revokeReason = reason ?? 'revoked';
      target.updatedAt = new Date();
      return target;
    },
    revokeAllActiveByUserId: async (userId: string, reason: string) => {
      let count = 0;
      for (const s of sessions) {
        if (s.userId === userId && s.status === 'ACTIVE') {
          s.status = 'REVOKED';
          s.revokedAt = new Date();
          s.revokeReason = reason;
          s.updatedAt = new Date();
          count += 1;
        }
      }
      return count;
    },
  } as never;

  const authOutboxService = {
    enqueueSessionCreated: async () => undefined,
    enqueueSessionRefreshed: async () => undefined,
    enqueueSessionRevoked: async () => undefined,
  } as never;

  const adminAuditService = {
    record: async () => undefined,
  } as never;

  const service = new AuthService(
    userAccountRepository,
    authSessionRepository,
    hashService,
    new OpaqueTokenService(),
    authOutboxService,
    adminAuditService,
  );

  return { service, sessions, hashService, username: mockUser.username };
}

test('Vietnam day boundary helpers compute 00:00 and 23:59:59.999 GMT+7 accurately', () => {
  const beforeMidnightVn = new Date('2026-04-12T16:59:59.999Z'); // 2026-04-12 23:59:59.999 +07:00
  const atMidnightVn = new Date('2026-04-12T17:00:00.000Z'); // 2026-04-13 00:00:00.000 +07:00

  assert.equal(getVietnamDateKey(beforeMidnightVn), '2026-04-12');
  assert.equal(getVietnamDateKey(atMidnightVn), '2026-04-13');
  assert.equal(isDifferentVietnamDay(beforeMidnightVn, atMidnightVn), true);
  assert.equal(
    isDifferentVietnamDay(new Date('2026-04-12T01:00:00.000Z'), beforeMidnightVn),
    false,
  );

  const endOfDay = getEndOfVietnamDay(new Date('2026-04-12T02:00:00.000Z'));
  assert.equal(endOfDay.toISOString(), '2026-04-12T16:59:59.999Z');

  const capped = capExpiryToVietnamDay(
    new Date('2026-04-15T10:00:00.000Z'),
    new Date('2026-04-12T02:00:00.000Z'),
  );
  assert.equal(capped.toISOString(), '2026-04-12T16:59:59.999Z');
});

test('Single-device policy: Device B login immediately revokes Device A session with REPLACED_BY_NEW_LOGIN', async () => {
  const { service, sessions, username } = createInMemorySessionFixture();

  const deviceA = await service.login({ username, password: 'Ops@2026', roleGroup: 'OPS' });
  const expectedEndOfToday = getEndOfVietnamDay(deviceA.session.issuedAt).getTime();

  // Token expiries must never exceed 23:59:59.999 GMT+7 today
  assert.ok(new Date(deviceA.tokens.accessTokenExpiresAt).getTime() <= expectedEndOfToday);
  assert.ok(new Date(deviceA.tokens.refreshTokenExpiresAt).getTime() <= expectedEndOfToday);

  // Device A is active initially
  const introspectA1 = await service.introspect({ accessToken: deviceA.tokens.accessToken });
  assert.equal(introspectA1.active, true);
  assert.ok(
    new Date(introspectA1.accessTokenExpiresAt ?? 0).getTime() <= expectedEndOfToday,
    'Sliding expiry on introspect must also stay capped at Vietnam midnight',
  );

  // Device B logs into the same account
  const deviceB = await service.login({ username, password: 'Ops@2026', roleGroup: 'OPS' });
  assert.equal(sessions.length, 2);
  assert.equal(sessions[0].status, 'REVOKED');
  assert.equal(sessions[0].revokeReason, SESSION_REVOKE_REASON_REPLACED);
  assert.equal(sessions[1].status, 'ACTIVE');

  // Device A introspect returns active=false with Vietnamese single-device message
  const introspectA2 = await service.introspect({ accessToken: deviceA.tokens.accessToken });
  assert.equal(introspectA2.active, false);
  assert.equal(introspectA2.revokeReason, SESSION_REVOKE_REASON_REPLACED);
  assert.match(introspectA2.message ?? '', /thiết bị khác/i);

  // Device A refresh is rejected with 401 and the same clear Vietnamese reason
  await assert.rejects(
    () => service.refresh({ refreshToken: deviceA.tokens.refreshToken, roleGroup: 'OPS' }),
    (err: unknown) => {
      assert.ok(err instanceof UnauthorizedException);
      assert.match(err.message, /thiết bị khác/i);
      return true;
    },
  );

  // Device B remains active and can introspect cleanly
  const introspectB = await service.introspect({ accessToken: deviceB.tokens.accessToken });
  assert.equal(introspectB.active, true);
  assert.equal(introspectB.user?.username, username);
});

test('Daily expiry policy: session issued on a previous Vietnam day is revoked on introspect and refresh', async () => {
  const { service, sessions, username } = createInMemorySessionFixture();

  const loginRes = await service.login({ username, password: 'Ops@2026', roleGroup: 'OPS' });
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);

  // Simulate session issued yesterday (even if DB expiry timestamp were somehow in the future)
  sessions[0].issuedAt = yesterday;
  sessions[0].accessTokenExpiresAt = new Date(Date.now() + 60 * 60 * 1000);
  sessions[0].refreshTokenExpiresAt = new Date(Date.now() + 60 * 60 * 1000);

  const introspectRes = await service.introspect({ accessToken: loginRes.tokens.accessToken });
  assert.equal(introspectRes.active, false);
  assert.equal(introspectRes.revokeReason, SESSION_REVOKE_REASON_DAILY_EXPIRED);
  assert.match(introspectRes.message ?? '', /00:00/);
  assert.equal(sessions[0].status, 'REVOKED');

  // Also test refresh directly on an unrevoked session from yesterday
  const loginRes2 = await service.login({ username, password: 'Ops@2026', roleGroup: 'OPS' });
  sessions[1].issuedAt = yesterday;
  sessions[1].refreshTokenExpiresAt = new Date(Date.now() + 60 * 60 * 1000);

  await assert.rejects(
    () => service.refresh({ refreshToken: loginRes2.tokens.refreshToken, roleGroup: 'OPS' }),
    (err: unknown) => {
      assert.ok(err instanceof UnauthorizedException);
      assert.match(err.message, /00:00/);
      return true;
    },
  );
  assert.equal(sessions[1].status, 'REVOKED');
  assert.equal(sessions[1].revokeReason, SESSION_REVOKE_REASON_DAILY_EXPIRED);
});

test('Same-day expired access token still allows refresh within the same Vietnam day', async () => {
  const { service, sessions, username } = createInMemorySessionFixture();

  const loginRes = await service.login({ username, password: 'Ops@2026', roleGroup: 'OPS' });
  // Expire only the access token while keeping refreshTokenExpiresAt valid today
  sessions[0].accessTokenExpiresAt = new Date(Date.now() - 1000);
  sessions[0].refreshTokenExpiresAt = getEndOfVietnamDay(new Date());

  const introspectRes = await service.introspect({ accessToken: loginRes.tokens.accessToken });
  assert.equal(introspectRes.active, false);
  assert.equal(sessions[0].status, 'ACTIVE', 'Session must stay ACTIVE so refresh can rotate tokens today');

  const refreshed = await service.refresh({
    refreshToken: loginRes.tokens.refreshToken,
    roleGroup: 'OPS',
  });
  assert.equal(refreshed.user.username, username);
  assert.ok(
    new Date(refreshed.tokens.accessTokenExpiresAt).getTime() <=
      getEndOfVietnamDay(sessions[0].issuedAt).getTime(),
  );
});
