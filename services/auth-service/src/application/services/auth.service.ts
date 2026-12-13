import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';

import type {
  AuthSession,
  AuthPortalRoleGroup,
  ChangePasswordInput,
  ChangePasswordResult,
  IntrospectInput,
  IntrospectResult,
  LoginInput,
  LoginResult,
  LogoutInput,
  LogoutResult,
  RefreshSessionInput,
  UpdateOwnProfileInput,
} from '../../domain/entities/auth-session.entity';
import type {
  AuthenticatedUser,
  RegisterCustomerInput,
  UserAccount,
  UserAccountListFilters,
  UserAccountUpdateInput,
  UserAccountView,
  UserCreateInput,
  UserRoleGroup,
  UserStatus,
  UserUpdateInput,
} from '../../domain/entities/user-account.entity';
import { AuthSessionRepository } from '../../domain/repositories/auth-session.repository';
import { UserAccountRepository } from '../../domain/repositories/user-account.repository';
import { HashService } from '../../infrastructure/security/hash.service';
import { OpaqueTokenService } from '../../infrastructure/security/opaque-token.service';
import { AuthOutboxService } from '../../messaging/outbox/auth-outbox.service';
import {
  AdminAuditService,
  type AdminAuditContext,
} from './admin-audit.service';

const EMPLOYEE_LOGIN_CODE_PATTERN = /^\d{8}$/;
const ADMIN_CODE_PATTERN = /^10000\d{3}$/;
const OPS_CODE_PATTERN = /^20000\d{3}$/;
const COURIER_CODE_PATTERN = /^3000\d{4}$/;
const MERCHANT_CODE_PATTERN = /^411\d{5}$/;
const DEFAULT_EMPLOYEE_PASSWORD = 'password';

const OPS_ROLE_SET = new Set([
  'OPS',
  'OPS_ADMIN',
  'OPS_VIEWER',
  'OPS_MANAGER',
  'OPS_STAFF',
  'HQ_OPS',
  'REGIONAL_OPS',
  'PROVINCIAL_OPS',
  'HUB_OPS',
  'DISPATCHER',
  'SORTER',
  'INVENTORY_CLERK',
  'CUSTOMER_SERVICE_OPS',
]);
const ADMIN_ROLE_SET = new Set(['SYSTEM_ADMIN', 'ADMIN']);
const COURIER_ROLE_SET = new Set(['COURIER', 'SHIPPER']);
const MERCHANT_ROLE_SET = new Set(['MERCHANT']);
const CUSTOMER_ROLE_SET = new Set(['CUSTOMER']);

interface FailedLoginRecord {
  attempts: number;
  firstAttemptAt: number;
  lockedUntil: number | null;
}

const DEFAULT_MAX_FAILED_LOGIN_ATTEMPTS = 5;
const DEFAULT_LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes
const VIETNAM_TZ_OFFSET_MS = 7 * 60 * 60 * 1000; // Asia/Ho_Chi_Minh (UTC+7, no DST)

export const SESSION_REVOKE_REASON_REPLACED = 'REPLACED_BY_NEW_LOGIN';
export const SESSION_REVOKE_REASON_DAILY_EXPIRED = 'DAILY_SESSION_EXPIRED';
export const SESSION_REVOKE_REASON_EXPIRED = 'SESSION_EXPIRED';

export function getVietnamDateKey(date: Date): string {
  const vnTime = new Date(date.getTime() + VIETNAM_TZ_OFFSET_MS);
  const year = vnTime.getUTCFullYear();
  const month = String(vnTime.getUTCMonth() + 1).padStart(2, '0');
  const day = String(vnTime.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getEndOfVietnamDay(date: Date): Date {
  const vnTime = new Date(date.getTime() + VIETNAM_TZ_OFFSET_MS);
  const endOfVnDayUtcMs =
    Date.UTC(
      vnTime.getUTCFullYear(),
      vnTime.getUTCMonth(),
      vnTime.getUTCDate(),
      23,
      59,
      59,
      999,
    ) - VIETNAM_TZ_OFFSET_MS;
  return new Date(endOfVnDayUtcMs);
}

export function isDifferentVietnamDay(issuedAt: Date, now: Date = new Date()): boolean {
  return getVietnamDateKey(issuedAt) !== getVietnamDateKey(now);
}

export function capExpiryToVietnamDay(candidate: Date, referenceDate: Date): Date {
  const endOfDay = getEndOfVietnamDay(referenceDate);
  return candidate.getTime() <= endOfDay.getTime() ? candidate : endOfDay;
}

export function formatSessionRevokeMessage(revokeReason?: string | null): string {
  if (revokeReason === SESSION_REVOKE_REASON_REPLACED) {
    return 'Tài khoản đã được đăng nhập trên thiết bị khác. Phiên làm việc hiện tại đã kết thúc, vui lòng đăng nhập lại.';
  }
  if (revokeReason === SESSION_REVOKE_REASON_DAILY_EXPIRED) {
    return 'Phiên làm việc trong ngày đã kết thúc (00:00). Vui lòng đăng nhập lại cho ngày làm việc mới.';
  }
  return 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.';
}

@Injectable()
export class AuthService {
  private readonly failedLoginTracker = new Map<string, FailedLoginRecord>();
  private readonly maxFailedLoginAttempts = Math.max(
    1,
    Number.parseInt(process.env.AUTH_MAX_FAILED_ATTEMPTS ?? '', 10) ||
      DEFAULT_MAX_FAILED_LOGIN_ATTEMPTS,
  );
  private readonly lockoutDurationMs = Math.max(
    1000,
    Number.parseInt(process.env.AUTH_LOCKOUT_DURATION_MS ?? '', 10) ||
      DEFAULT_LOCKOUT_DURATION_MS,
  );

  constructor(
    @Inject(UserAccountRepository)
    private readonly userAccountRepository: UserAccountRepository,
    @Inject(AuthSessionRepository)
    private readonly authSessionRepository: AuthSessionRepository,
    private readonly hashService: HashService,
    private readonly opaqueTokenService: OpaqueTokenService,
    private readonly authOutboxService: AuthOutboxService,
    private readonly adminAuditService: AdminAuditService,
  ) {}

  getLoginLockoutStatus(username: string): {
    isLocked: boolean;
    attempts: number;
    maxAttempts: number;
    retryAfterSeconds: number;
  } {
    const key = username.trim().toLowerCase();
    const record = this.failedLoginTracker.get(key);
    const now = Date.now();

    if (!record) {
      return {
        isLocked: false,
        attempts: 0,
        maxAttempts: this.maxFailedLoginAttempts,
        retryAfterSeconds: 0,
      };
    }

    if (record.lockedUntil && record.lockedUntil > now) {
      return {
        isLocked: true,
        attempts: record.attempts,
        maxAttempts: this.maxFailedLoginAttempts,
        retryAfterSeconds: Math.ceil((record.lockedUntil - now) / 1000),
      };
    }

    if (record.lockedUntil && record.lockedUntil <= now) {
      this.failedLoginTracker.delete(key);
    }

    return {
      isLocked: false,
      attempts: record.lockedUntil ? 0 : record.attempts,
      maxAttempts: this.maxFailedLoginAttempts,
      retryAfterSeconds: 0,
    };
  }

  clearLoginLockout(username: string): void {
    this.failedLoginTracker.delete(username.trim().toLowerCase());
  }

  private assertAccountNotLocked(username: string): void {
    const status = this.getLoginLockoutStatus(username);
    if (status.isLocked) {
      const minutesLeft = Math.max(1, Math.ceil(status.retryAfterSeconds / 60));
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          code: 'ACCOUNT_LOCKED',
          message: `Tài khoản tạm khóa ${minutesLeft} phút do nhập sai mật khẩu quá ${status.maxAttempts} lần liên tiếp.`,
          retryAfterSeconds: status.retryAfterSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async recordFailedLoginAttempt(
    username: string,
    user: UserAccount | null,
  ): Promise<void> {
    const key = username.trim().toLowerCase();
    const now = Date.now();
    const current = this.failedLoginTracker.get(key);
    const isWindowExpired =
      !current || now - current.firstAttemptAt > this.lockoutDurationMs;

    const nextAttempts = isWindowExpired ? 1 : current.attempts + 1;
    const lockedUntil =
      nextAttempts >= this.maxFailedLoginAttempts
        ? now + this.lockoutDurationMs
        : null;

    this.failedLoginTracker.set(key, {
      attempts: nextAttempts,
      firstAttemptAt: isWindowExpired ? now : current.firstAttemptAt,
      lockedUntil,
    });

    if (lockedUntil) {
      await this.adminAuditService.record({
        action: 'AUTH_ACCOUNT_LOCKED',
        targetType: 'USER',
        targetId: user?.id ?? key,
        before: { attempts: nextAttempts - 1 },
        after: {
          username: key,
          attempts: nextAttempts,
          lockedUntil: new Date(lockedUntil).toISOString(),
        },
      });
      this.assertAccountNotLocked(username);
    }
  }

  async login(input: LoginInput): Promise<LoginResult> {
    if (!input.username || !input.password) {
      throw new BadRequestException('username and password are required.');
    }

    this.assertAccountNotLocked(input.username);

    const user = await this.userAccountRepository.findByUsername(input.username);

    if (!user || user.status !== 'ACTIVE') {
      await this.recordFailedLoginAttempt(input.username, user);
      throw new UnauthorizedException('Sai tên đăng nhập hoặc mật khẩu.');
    }

    if (!this.hashService.verify(input.password, user.passwordHash)) {
      await this.recordFailedLoginAttempt(input.username, user);
      throw new UnauthorizedException('Sai tên đăng nhập hoặc mật khẩu.');
    }

    this.assertUserMatchesLoginRoleGroup(
      user,
      this.normalizeLoginRoleGroup(input.roleGroup),
    );

    this.clearLoginLockout(input.username);

    // Enforce Single Active Device Policy: revoke any prior active session(s) of this account
    await this.authSessionRepository.revokeAllActiveByUserId(
      user.id,
      SESSION_REVOKE_REASON_REPLACED,
    );

    const issuedAt = new Date();
    const rawTokens = this.opaqueTokenService.issueTokens(issuedAt);
    const accessTokenExpiresAt = capExpiryToVietnamDay(
      new Date(rawTokens.accessTokenExpiresAt),
      issuedAt,
    );
    const refreshTokenExpiresAt = capExpiryToVietnamDay(
      new Date(rawTokens.refreshTokenExpiresAt),
      issuedAt,
    );
    const tokens = {
      ...rawTokens,
      accessTokenExpiresAt: accessTokenExpiresAt.toISOString(),
      refreshTokenExpiresAt: refreshTokenExpiresAt.toISOString(),
      expiresInSeconds: Math.max(
        1,
        Math.floor((accessTokenExpiresAt.getTime() - issuedAt.getTime()) / 1000),
      ),
      refreshExpiresInSeconds: Math.max(
        1,
        Math.floor((refreshTokenExpiresAt.getTime() - issuedAt.getTime()) / 1000),
      ),
    };
    const session = await this.authSessionRepository.create({
      userId: user.id,
      accessTokenHash: this.hashService.digest(tokens.accessToken),
      refreshTokenHash: this.hashService.digest(tokens.refreshToken),
      issuedAt,
      accessTokenExpiresAt,
      refreshTokenExpiresAt,
    });

    await this.authOutboxService.enqueueSessionCreated(session, user.username);

    return {
      user: this.toAuthenticatedUser(user),
      session,
      tokens,
    };
  }

  async refresh(input: RefreshSessionInput): Promise<LoginResult> {
    if (!input.refreshToken) {
      throw new BadRequestException('refreshToken is required.');
    }

    const refreshTokenHash = this.hashService.digest(input.refreshToken);
    const currentSession = await this.authSessionRepository.findByRefreshTokenHash(
      refreshTokenHash,
    );

    if (!currentSession) {
      throw new UnauthorizedException(formatSessionRevokeMessage(null));
    }

    if (currentSession.status !== 'ACTIVE') {
      throw new UnauthorizedException(
        formatSessionRevokeMessage(currentSession.revokeReason),
      );
    }

    const now = new Date();
    if (isDifferentVietnamDay(currentSession.issuedAt, now)) {
      await this.authSessionRepository.revoke(
        currentSession.id,
        SESSION_REVOKE_REASON_DAILY_EXPIRED,
      );
      throw new UnauthorizedException(
        formatSessionRevokeMessage(SESSION_REVOKE_REASON_DAILY_EXPIRED),
      );
    }

    if (this.isExpired(currentSession.refreshTokenExpiresAt, now)) {
      await this.authSessionRepository.revoke(
        currentSession.id,
        SESSION_REVOKE_REASON_EXPIRED,
      );
      throw new UnauthorizedException(
        formatSessionRevokeMessage(SESSION_REVOKE_REASON_EXPIRED),
      );
    }

    const user = await this.getActiveUser(currentSession.userId);
    this.assertUserMatchesLoginRoleGroup(
      user,
      this.normalizeLoginRoleGroup(input.roleGroup),
    );
    const rawTokens = this.opaqueTokenService.issueTokens(now);
    const accessTokenExpiresAt = capExpiryToVietnamDay(
      new Date(rawTokens.accessTokenExpiresAt),
      currentSession.issuedAt,
    );
    const refreshTokenExpiresAt = capExpiryToVietnamDay(
      new Date(rawTokens.refreshTokenExpiresAt),
      currentSession.issuedAt,
    );
    const tokens = {
      ...rawTokens,
      accessTokenExpiresAt: accessTokenExpiresAt.toISOString(),
      refreshTokenExpiresAt: refreshTokenExpiresAt.toISOString(),
      expiresInSeconds: Math.max(
        1,
        Math.floor((accessTokenExpiresAt.getTime() - now.getTime()) / 1000),
      ),
      refreshExpiresInSeconds: Math.max(
        1,
        Math.floor((refreshTokenExpiresAt.getTime() - now.getTime()) / 1000),
      ),
    };
    const session = await this.authSessionRepository.rotateTokens(currentSession.id, {
      accessTokenHash: this.hashService.digest(tokens.accessToken),
      refreshTokenHash: this.hashService.digest(tokens.refreshToken),
      accessTokenExpiresAt,
      refreshTokenExpiresAt,
    });

    await this.authOutboxService.enqueueSessionRefreshed(session, user.username);

    return {
      user: this.toAuthenticatedUser(user),
      session,
      tokens,
    };
  }

  async logout(input: LogoutInput): Promise<LogoutResult> {
    const accessToken = input.accessToken ?? null;
    const refreshToken = input.refreshToken ?? null;

    if (!accessToken && !refreshToken) {
      throw new BadRequestException(
        'accessToken or refreshToken is required for logout.',
      );
    }

    const session =
      (accessToken
        ? await this.authSessionRepository.findActiveByAccessTokenHash(
            this.hashService.digest(accessToken),
          )
        : null) ??
      (refreshToken
        ? await this.authSessionRepository.findActiveByRefreshTokenHash(
            this.hashService.digest(refreshToken),
          )
        : null);

    if (!session) {
      return {
        revoked: false,
        sessionId: null,
      };
    }

    const revokedSession = await this.authSessionRepository.revoke(
      session.id,
      'logout',
    );
    const user = await this.userAccountRepository.findById(revokedSession.userId);

    await this.authOutboxService.enqueueSessionRevoked(
      revokedSession,
      user?.username ?? revokedSession.userId,
    );

    return {
      revoked: true,
      sessionId: revokedSession.id,
    };
  }

  async introspect(input: IntrospectInput): Promise<IntrospectResult> {
    if (!input.accessToken) {
      throw new BadRequestException('accessToken is required.');
    }

    const accessTokenHash = this.hashService.digest(input.accessToken);
    const session = await this.authSessionRepository.findByAccessTokenHash(
      accessTokenHash,
    );

    if (!session) {
      return {
        active: false,
        sessionId: null,
        user: null,
        accessTokenExpiresAt: null,
        revokeReason: 'SESSION_NOT_FOUND',
        message: formatSessionRevokeMessage(null),
      };
    }

    if (session.status !== 'ACTIVE') {
      return {
        active: false,
        sessionId: null,
        user: null,
        accessTokenExpiresAt: null,
        revokeReason: session.revokeReason,
        message: formatSessionRevokeMessage(session.revokeReason),
      };
    }

    const now = new Date();
    if (isDifferentVietnamDay(session.issuedAt, now)) {
      await this.authSessionRepository.revoke(
        session.id,
        SESSION_REVOKE_REASON_DAILY_EXPIRED,
      );
      return {
        active: false,
        sessionId: null,
        user: null,
        accessTokenExpiresAt: null,
        revokeReason: SESSION_REVOKE_REASON_DAILY_EXPIRED,
        message: formatSessionRevokeMessage(SESSION_REVOKE_REASON_DAILY_EXPIRED),
      };
    }

    if (this.isExpired(session.accessTokenExpiresAt, now)) {
      if (this.isExpired(session.refreshTokenExpiresAt, now)) {
        await this.authSessionRepository.revoke(
          session.id,
          SESSION_REVOKE_REASON_EXPIRED,
        );
      }
      return {
        active: false,
        sessionId: null,
        user: null,
        accessTokenExpiresAt: null,
        revokeReason: SESSION_REVOKE_REASON_EXPIRED,
        message: formatSessionRevokeMessage(SESSION_REVOKE_REASON_EXPIRED),
      };
    }

    const accessTtlSeconds = Number(process.env.ACCESS_TOKEN_TTL_SECONDS ?? 86400);
    const slidingExpiresAt = capExpiryToVietnamDay(
      new Date(now.getTime() + accessTtlSeconds * 1000),
      session.issuedAt,
    );
    const touchedSession = await this.authSessionRepository.touch(
      session.id,
      slidingExpiresAt,
    );
    const user = await this.userAccountRepository.findById(touchedSession.userId);

    if (!user || user.status !== 'ACTIVE') {
      return {
        active: false,
        sessionId: null,
        user: null,
        accessTokenExpiresAt: null,
        revokeReason: 'USER_INACTIVE',
        message: 'Tài khoản đã bị vô hiệu hóa hoặc không tồn tại.',
      };
    }

    return {
      active: true,
      sessionId: touchedSession.id,
      user: this.toAuthenticatedUser(user),
      accessTokenExpiresAt: touchedSession.accessTokenExpiresAt.toISOString(),
      revokeReason: null,
      message: null,
    };
  }

  async updateOwnProfile(
    input: UpdateOwnProfileInput,
  ): Promise<AuthenticatedUser> {
    const session = await this.getActiveSession(input.accessToken);
    const currentUser = await this.getActiveUser(session.userId);
    const displayName =
      input.displayName !== undefined
        ? this.normalizeOptionalText(input.displayName, 120) ?? null
        : currentUser.displayName;
    const phone =
      input.phone !== undefined
        ? this.normalizeOptionalText(input.phone, 30) ?? null
        : currentUser.phone;

    const updatedUser = await this.userAccountRepository.update(currentUser.id, {
      displayName,
      phone,
    });

    return this.toAuthenticatedUser(updatedUser);
  }

  async changePassword(
    input: ChangePasswordInput,
  ): Promise<ChangePasswordResult> {
    const session = await this.getActiveSession(input.accessToken);
    const user = await this.getActiveUser(session.userId);
    const currentPassword = this.normalizeRequiredText(
      input.currentPassword,
      'currentPassword',
      128,
    );
    const newPassword = this.normalizePassword(input.newPassword);

    if (!this.hashService.verify(currentPassword, user.passwordHash)) {
      throw new UnauthorizedException('Current password is incorrect.');
    }

    await this.userAccountRepository.update(user.id, {
      passwordHash: this.hashService.digest(newPassword),
    });

    return {
      changed: true,
      userId: user.id,
    };
  }

  async listUsers(filters: UserAccountListFilters = {}): Promise<UserAccountView[]> {
    const users = await this.userAccountRepository.list({
      roleGroup: this.normalizeRoleGroup(filters.roleGroup),
      status: this.normalizeStatusFilter(filters.status),
      hubCode: this.normalizeOptionalCode(filters.hubCode),
      q: this.normalizeOptionalText(filters.q, 120),
    });

    return users.map((user) => this.toUserAccountView(user));
  }

  async createUser(
    input: UserCreateInput,
    auditContext?: AdminAuditContext,
  ): Promise<UserAccountView> {
    const normalizedInput = this.normalizeCreateUserInput(input);

    const existingUser = await this.userAccountRepository.findByUsername(
      normalizedInput.username,
    );

    if (existingUser) {
      throw new ConflictException(
        `Username "${normalizedInput.username}" already exists.`,
      );
    }

    const user = await this.userAccountRepository.create({
      id: normalizedInput.username,
      username: normalizedInput.username,
      passwordHash: this.hashService.digest(normalizedInput.password),
      roles: normalizedInput.roles,
      status: normalizedInput.status,
      displayName: normalizedInput.displayName,
      phone: normalizedInput.phone,
      hubCodes: normalizedInput.hubCodes,
    });

    await this.adminAuditService.record({
      context: auditContext,
      action: 'USER_CREATED',
      targetType: 'USER',
      targetId: user.id,
      before: null,
      after: this.toUserAccountView(user),
    });

    return this.toUserAccountView(user);
  }

  async registerCustomer(
    input: RegisterCustomerInput,
    auditContext?: AdminAuditContext,
  ): Promise<UserAccountView> {
    const username = this.normalizeLoginCode(input.username, 'username');
    const password = input.password
      ? this.normalizeRequiredText(input.password, 'password', 128)
      : DEFAULT_EMPLOYEE_PASSWORD;
    const displayName =
      this.normalizeOptionalText(input.displayName, 120) ?? username;
    const phone =
      this.normalizeOptionalText(input.phone, 30) ?? username;

    const existingUser = await this.userAccountRepository.findByUsername(username);

    if (existingUser) {
      throw new ConflictException(`Username "${username}" already exists.`);
    }

    const user = await this.userAccountRepository.create({
      id: username,
      username,
      passwordHash: this.hashService.digest(password),
      roles: ['CUSTOMER'],
      status: 'ACTIVE',
      displayName,
      phone,
      hubCodes: [],
    });

    try {
      const masterdataUrl =
        process.env.MASTERDATA_SERVICE_URL || 'http://localhost:3001';
      await fetch(`${masterdataUrl}/customer-profiles`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: user.id,
          fullName: displayName,
          phone,
          email: input.email ? input.email.trim() : null,
        }),
      });
    } catch (err) {
      console.error('Failed to sync CustomerProfile in masterdata-service:', err);
    }

    await this.adminAuditService.record({
      context: auditContext,
      action: 'CUSTOMER_REGISTERED',
      targetType: 'USER',
      targetId: user.id,
      before: null,
      after: this.toUserAccountView(user),
    });

    return this.toUserAccountView(user);
  }

  async updateUser(
    id: string,
    input: UserUpdateInput,
    auditContext?: AdminAuditContext,
  ): Promise<UserAccountView> {
    const currentUser = await this.getUserById(id);
    const normalizedInput = this.normalizeUpdateUserInput(input);

    if (Object.keys(normalizedInput).length === 0) {
      return this.toUserAccountView(currentUser);
    }

    if (normalizedInput.username && normalizedInput.username !== currentUser.username) {
      throw new BadRequestException(
        'username is employee/merchant code and cannot be changed after creation.',
      );
    }

    const effectiveUsername = normalizedInput.username ?? currentUser.username;
    const effectiveRoles = normalizedInput.roles ?? currentUser.roles;
    this.assertUsernameRoleCompatibility(effectiveUsername, effectiveRoles);

    const payload: UserAccountUpdateInput = {
      roles: normalizedInput.roles,
      status: normalizedInput.status,
      displayName: normalizedInput.displayName,
      phone: normalizedInput.phone,
      hubCodes: normalizedInput.hubCodes,
    };

    if (normalizedInput.password) {
      payload.passwordHash = this.hashService.digest(normalizedInput.password);
    }

    const user = await this.userAccountRepository.update(id, payload);

    await this.adminAuditService.record({
      context: auditContext,
      action:
        currentUser.status !== user.status && user.status === 'DISABLED'
          ? 'USER_DISABLED'
          : 'USER_UPDATED',
      targetType: 'USER',
      targetId: user.id,
      before: this.toUserAccountView(currentUser),
      after: this.toUserAccountView(user),
    });

    return this.toUserAccountView(user);
  }

  async deleteUser(
    id: string,
    auditContext?: AdminAuditContext,
  ): Promise<{ deleted: boolean; userId: string | null }> {
    const user = await this.userAccountRepository.findById(id);

    if (!user) {
      return {
        deleted: false,
        userId: null,
      };
    }

    const deleted = await this.userAccountRepository.delete(id);

    if (deleted) {
      await this.adminAuditService.record({
        context: auditContext,
        action: 'USER_DELETED',
        targetType: 'USER',
        targetId: user.id,
        before: this.toUserAccountView(user),
        after: null,
      });
    }

    return {
      deleted,
      userId: deleted ? id : null,
    };
  }

  private async getActiveUser(userId: string): Promise<UserAccount> {
    const user = await this.userAccountRepository.findById(userId);

    if (!user || user.status !== 'ACTIVE') {
      throw new UnauthorizedException('User account is not active.');
    }

    return user;
  }

  private async getActiveSession(accessToken: string): Promise<AuthSession> {
    if (!accessToken) {
      throw new BadRequestException('accessToken is required.');
    }

    const session = await this.authSessionRepository.findByAccessTokenHash(
      this.hashService.digest(accessToken),
    );

    if (!session) {
      throw new UnauthorizedException(formatSessionRevokeMessage(null));
    }

    if (session.status !== 'ACTIVE') {
      throw new UnauthorizedException(
        formatSessionRevokeMessage(session.revokeReason),
      );
    }

    const now = new Date();
    if (isDifferentVietnamDay(session.issuedAt, now)) {
      await this.authSessionRepository.revoke(
        session.id,
        SESSION_REVOKE_REASON_DAILY_EXPIRED,
      );
      throw new UnauthorizedException(
        formatSessionRevokeMessage(SESSION_REVOKE_REASON_DAILY_EXPIRED),
      );
    }

    if (this.isExpired(session.accessTokenExpiresAt, now)) {
      if (this.isExpired(session.refreshTokenExpiresAt, now)) {
        await this.authSessionRepository.revoke(
          session.id,
          SESSION_REVOKE_REASON_EXPIRED,
        );
      }
      throw new UnauthorizedException(
        formatSessionRevokeMessage(SESSION_REVOKE_REASON_EXPIRED),
      );
    }

    const accessTtlSeconds = Number(process.env.ACCESS_TOKEN_TTL_SECONDS ?? 86400);
    const slidingExpiresAt = capExpiryToVietnamDay(
      new Date(now.getTime() + accessTtlSeconds * 1000),
      session.issuedAt,
    );
    return this.authSessionRepository.touch(session.id, slidingExpiresAt);
  }

  private async getUserById(userId: string): Promise<UserAccount> {
    const user = await this.userAccountRepository.findById(userId);

    if (!user) {
      throw new NotFoundException(`User "${userId}" was not found.`);
    }

    return user;
  }

  private isExpired(date: Date, now: Date = new Date()): boolean {
    return date.getTime() <= now.getTime();
  }

  private toAuthenticatedUser(user: UserAccount): AuthenticatedUser {
    return {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      phone: user.phone,
      roles: user.roles,
      hubCodes: user.hubCodes,
    };
  }

  private toUserAccountView(user: UserAccount): UserAccountView {
    return {
      id: user.id,
      username: user.username,
      status: user.status,
      roles: user.roles,
      displayName: user.displayName,
      phone: user.phone,
      hubCodes: user.hubCodes,
      createdAt: user.createdAt.toISOString(),
      updatedAt: user.updatedAt.toISOString(),
    };
  }

  private normalizeCreateUserInput(input: UserCreateInput): {
    username: string;
    password: string;
    roles: string[];
    status: UserStatus;
    displayName: string | null;
    phone: string | null;
    hubCodes: string[];
  } {
    const username = this.normalizeLoginCode(input.username, 'username');
    const optionalPassword = this.normalizeOptionalPassword(input.password);
    const roles = this.normalizeRoles(input.roles);
    const password = this.resolveCreatePassword(optionalPassword, roles);

    this.assertUsernameRoleCompatibility(username, roles);

    return {
      username,
      password,
      roles,
      status: this.normalizeStatus(input.status, 'ACTIVE'),
      displayName: this.normalizeOptionalText(input.displayName, 120) ?? null,
      phone: this.normalizeOptionalText(input.phone, 30) ?? null,
      hubCodes: this.normalizeHubCodes(input.hubCodes),
    };
  }

  private normalizeUpdateUserInput(input: UserUpdateInput): {
    username?: string;
    password?: string;
    roles?: string[];
    status?: UserStatus;
    displayName?: string | null;
    phone?: string | null;
    hubCodes?: string[];
  } {
    const normalizedInput: {
      username?: string;
      password?: string;
      roles?: string[];
      status?: UserStatus;
      displayName?: string | null;
      phone?: string | null;
      hubCodes?: string[];
    } = {};

    if (input.username !== undefined) {
      normalizedInput.username = this.normalizeLoginCode(
        input.username,
        'username',
      );
    }

    if (input.password !== undefined) {
      normalizedInput.password = this.normalizeRequiredText(
        input.password,
        'password',
        128,
      );
    }

    if (input.roles !== undefined) {
      normalizedInput.roles = this.normalizeRoles(input.roles);
    }

    if (input.status !== undefined) {
      normalizedInput.status = this.normalizeStatus(input.status, 'ACTIVE');
    }

    if (input.displayName !== undefined) {
      normalizedInput.displayName = this.normalizeOptionalText(
        input.displayName,
        120,
      ) ?? null;
    }

    if (input.phone !== undefined) {
      normalizedInput.phone = this.normalizeOptionalText(input.phone, 30) ?? null;
    }

    if (input.hubCodes !== undefined) {
      normalizedInput.hubCodes = this.normalizeHubCodes(input.hubCodes);
    }

    return normalizedInput;
  }

  private normalizeRequiredText(
    value: unknown,
    field: string,
    maxLength: number,
  ): string {
    if (typeof value !== 'string') {
      throw new BadRequestException(`${field} must be a string.`);
    }

    const normalizedValue = value.trim();

    if (!normalizedValue) {
      throw new BadRequestException(`${field} is required.`);
    }

    if (normalizedValue.length > maxLength) {
      throw new BadRequestException(
        `${field} must be at most ${maxLength} characters.`,
      );
    }

    return normalizedValue;
  }

  private normalizeLoginCode(value: unknown, field: string): string {
    return this.normalizeRequiredText(value, field, 64);
  }

  private normalizeOptionalPassword(value: unknown): string | undefined {
    const normalizedValue = this.normalizeOptionalText(value, 128);
    return normalizedValue && normalizedValue.length > 0 ? normalizedValue : undefined;
  }

  private normalizePassword(value: unknown): string {
    const password = this.normalizeRequiredText(value, 'newPassword', 128);

    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      throw new BadRequestException(
        'newPassword must be at least 8 characters and include letters and numbers.',
      );
    }

    return password;
  }

  private normalizeOptionalText(value: unknown, maxLength: number): string | undefined {
    if (value === undefined || value === null) {
      return undefined;
    }

    if (typeof value !== 'string') {
      throw new BadRequestException('Optional text fields must be strings.');
    }

    const normalizedValue = value.trim();

    if (!normalizedValue) {
      return undefined;
    }

    if (normalizedValue.length > maxLength) {
      throw new BadRequestException(
        `Optional text must be at most ${maxLength} characters.`,
      );
    }

    return normalizedValue;
  }

  private resolveCreatePassword(
    password: string | undefined,
    roles: string[],
  ): string {
    if (this.isEmployeeRoleSet(roles)) {
      return DEFAULT_EMPLOYEE_PASSWORD;
    }

    if (!password) {
      throw new BadRequestException('password is required for non-employee accounts.');
    }

    return password;
  }

  private assertUsernameRoleCompatibility(username: string, roles: string[]): void {
    if (roles.some((role) => ADMIN_ROLE_SET.has(role))) {
      if (!ADMIN_CODE_PATTERN.test(username)) {
        throw new BadRequestException(
          'Admin account code must match 10000xxx.',
        );
      }
      return;
    }

    if (roles.some((role) => OPS_ROLE_SET.has(role))) {
      if (!OPS_CODE_PATTERN.test(username)) {
        throw new BadRequestException(
          'Ops account code must match 20000xxx.',
        );
      }
      return;
    }

    if (roles.some((role) => COURIER_ROLE_SET.has(role))) {
      if (!COURIER_CODE_PATTERN.test(username)) {
        throw new BadRequestException(
          'Courier account code must match 3000xxxx.',
        );
      }
      return;
    }

    if (roles.some((role) => MERCHANT_ROLE_SET.has(role))) {
      return;
    }

    if (roles.some((role) => CUSTOMER_ROLE_SET.has(role))) {
      return;
    }
  }

  private assertUserMatchesLoginRoleGroup(
    user: UserAccount,
    roleGroup: AuthPortalRoleGroup | undefined,
  ): void {
    if (!roleGroup) {
      return;
    }

    if (this.userHasRoleGroup(user.roles, roleGroup)) {
      return;
    }

    throw new UnauthorizedException(
      `Tài khoản không thuộc nhóm quyền ${this.roleGroupLabel(roleGroup)}. Vui lòng đăng nhập đúng cổng hệ thống.`,
    );
  }

  private userHasRoleGroup(roles: string[], roleGroup: AuthPortalRoleGroup): boolean {
    if (roleGroup === 'CUSTOMER_APP' || roleGroup === 'CUSTOMER') {
      return roles.some((role) => CUSTOMER_ROLE_SET.has(role));
    }

    if (roleGroup === 'COURIER_APP') {
      return roles.some(
        (role) =>
          ADMIN_ROLE_SET.has(role) ||
          OPS_ROLE_SET.has(role) ||
          COURIER_ROLE_SET.has(role),
      );
    }

    if (roleGroup === 'OPS') {
      return roles.some(
        (role) => ADMIN_ROLE_SET.has(role) || OPS_ROLE_SET.has(role),
      );
    }

    if (roleGroup === 'SHIPPER') {
      return roles.some((role) => COURIER_ROLE_SET.has(role));
    }

    return roles.some((role) => MERCHANT_ROLE_SET.has(role));
  }

  private roleGroupLabel(roleGroup: AuthPortalRoleGroup): string {
    if (roleGroup === 'CUSTOMER_APP' || roleGroup === 'CUSTOMER') {
      return 'CUSTOMER';
    }

    if (roleGroup === 'COURIER_APP') {
      return 'COURIER hoặc OPS';
    }

    if (roleGroup === 'OPS') {
      return 'OPS';
    }

    if (roleGroup === 'SHIPPER') {
      return 'COURIER';
    }

    return 'MERCHANT';
  }

  private isEmployeeRoleSet(roles: string[]): boolean {
    return roles.some(
      (role) =>
        ADMIN_ROLE_SET.has(role) || OPS_ROLE_SET.has(role) || COURIER_ROLE_SET.has(role),
    );
  }

  private normalizeStatus(value: unknown, defaultValue: UserStatus): UserStatus {
    if (value === undefined || value === null) {
      return defaultValue;
    }

    if (value === 'ACTIVE' || value === 'DISABLED') {
      return value;
    }

    throw new BadRequestException('status must be ACTIVE or DISABLED.');
  }

  private normalizeStatusFilter(value: unknown): UserStatus | undefined {
    if (value === undefined || value === null || value === '') {
      return undefined;
    }

    return this.normalizeStatus(value, 'ACTIVE');
  }

  private normalizeRoles(value: unknown): string[] {
    if (!Array.isArray(value) || value.length === 0) {
      throw new BadRequestException('roles must be a non-empty string array.');
    }

    const roles = Array.from(
      new Set(
        value
          .map((item) => {
            if (typeof item !== 'string') {
              throw new BadRequestException('roles must be a string array.');
            }

            return item.trim().toUpperCase();
          })
          .filter((item) => item.length > 0),
      ),
    );

    if (roles.length === 0) {
      throw new BadRequestException('roles must contain at least one role.');
    }

    return roles;
  }

  private normalizeHubCodes(value: unknown): string[] {
    if (value === undefined || value === null) {
      return [];
    }

    if (!Array.isArray(value)) {
      throw new BadRequestException('hubCodes must be an array of strings.');
    }

    return Array.from(
      new Set(
        value
          .map((item) => {
            if (typeof item !== 'string') {
              throw new BadRequestException('hubCodes must be an array of strings.');
            }

            return item.trim().toUpperCase();
          })
          .filter((item) => item.length > 0),
      ),
    );
  }

  private normalizeOptionalCode(value: unknown): string | undefined {
    const normalizedValue = this.normalizeOptionalText(value, 64);
    return normalizedValue ? normalizedValue.toUpperCase() : undefined;
  }

  private normalizeRoleGroup(value: unknown): UserRoleGroup | undefined {
    if (value === undefined || value === null || value === '') {
      return undefined;
    }

    if (
      value === 'OPS' ||
      value === 'SHIPPER' ||
      value === 'MERCHANT' ||
      value === 'CUSTOMER'
    ) {
      return value;
    }

    throw new BadRequestException(
      'roleGroup must be OPS, SHIPPER, MERCHANT, or CUSTOMER.',
    );
  }

  private normalizeLoginRoleGroup(value: unknown): AuthPortalRoleGroup | undefined {
    if (value === undefined || value === null || value === '') {
      return undefined;
    }

    if (
      value === 'OPS' ||
      value === 'SHIPPER' ||
      value === 'MERCHANT' ||
      value === 'COURIER_APP' ||
      value === 'CUSTOMER' ||
      value === 'CUSTOMER_APP'
    ) {
      return value;
    }

    throw new BadRequestException(
      'roleGroup must be OPS, SHIPPER, MERCHANT, COURIER_APP, CUSTOMER, or CUSTOMER_APP.',
    );
  }
}
