export const ALL_SCOPES = ['files:read', 'files:write', 'files:delete', 'folders:write', 'stats:read', 'admin'] as const;
export type Scope = (typeof ALL_SCOPES)[number];

export type Role = 'admin' | 'editor' | 'viewer';

const ROLE_SCOPES: Record<Role, Scope[]> = {
  admin: [...ALL_SCOPES],
  editor: ['files:read', 'files:write', 'files:delete', 'folders:write', 'stats:read'],
  viewer: ['files:read', 'stats:read'],
};

export function scopesForRole(role: Role): Scope[] {
  return ROLE_SCOPES[role];
}

export function roleCan(role: Role, scope: Scope): boolean {
  return ROLE_SCOPES[role].includes(scope);
}

export function normalizeScopes(role: Role, input: unknown): Scope[] {
  if (!Array.isArray(input) || input.length === 0) return ['files:read'];
  const allowed = new Set(ROLE_SCOPES[role]);
  const scopes = [...new Set(input.map(String))].filter((scope): scope is Scope =>
    (ALL_SCOPES as readonly string[]).includes(scope),
  );
  const invalid = scopes.filter((scope) => !allowed.has(scope));
  if (invalid.length) {
    throw new Error(`These scopes are not allowed for role ${role}: ${invalid.join(', ')}`);
  }
  if (!scopes.length) throw new Error('At least one scope is required.');
  return scopes;
}
