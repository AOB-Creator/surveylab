import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';

export const IS_PUBLIC = 'isPublic';
/** Marks a route that needs no sign-in. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const ROLES = 'roles';
export type Role = 'researcher' | 'super_admin';
/** Restricts a route to the given roles (checked after sign-in). */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

export interface AuthUser {
  id: string;
  email: string;
  role: Role;
  uiLanguage: string;
}

/** The signed-in user, set by AuthGuard. */
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest().user);
