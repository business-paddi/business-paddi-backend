export const WORKSPACE_DOMAIN_SUFFIX = 'businesspaddi.com';

export const PSEUDO_PATTERN = /^(?!.*--)[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/;

export const OPT_IN_PLAN_KEYS = ['starter', 'growth', 'standard'] as const;
export type OptInPlanKey = (typeof OPT_IN_PLAN_KEYS)[number];

export const WORKSPACE_MODULES = [
  'overview',
  'inventory',
  'tasks',
  'team',
] as const;
export type WorkspaceModuleKey = (typeof WORKSPACE_MODULES)[number];

export const WORKSPACE_LAYOUT_STYLES = ['split', 'cards', 'compact'] as const;
export type WorkspaceLayoutStyle = (typeof WORKSPACE_LAYOUT_STYLES)[number];

export const WORKSPACE_ROLES = [
  'shift_lead',
  'sales_rep',
  'inventory_clerk',
  'operator',
] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

export const RESERVED_PSEUDOS: ReadonlySet<string> = new Set([
  'about',
  'account',
  'accounts',
  'admin',
  'alpha',
  'api',
  'app',
  'assets',
  'auth',
  'beta',
  'billing',
  'blog',
  'business',
  'businesses',
  'businesspaddi',
  'callback',
  'cdn',
  'checkout',
  'contact',
  'dashboard',
  'demo',
  'dev',
  'development',
  'dns',
  'docs',
  'email',
  'files',
  'ftp',
  'gateway',
  'health',
  'help',
  'images',
  'imap',
  'internal',
  'legal',
  'localhost',
  'login',
  'logout',
  'mail',
  'media',
  'metrics',
  'monitor',
  'mx',
  'news',
  'ns1',
  'ns2',
  'oauth',
  'owner',
  'paddi',
  'pay',
  'payments',
  'paystack',
  'plans',
  'pop',
  'portal',
  'preview',
  'pricing',
  'privacy',
  'prod',
  'production',
  'proxy',
  'qa',
  'register',
  'root',
  'sandbox',
  'security',
  'signup',
  'smtp',
  'ssh',
  'staff',
  'stage',
  'staging',
  'static',
  'status',
  'subscribe',
  'subscription',
  'subscriptions',
  'support',
  'system',
  'team',
  'terms',
  'test',
  'testing',
  'trust',
  'uploads',
  'vpn',
  'webhook',
  'webhooks',
  'workspace',
  'workspaces',
  'www',
]);

export function normalizePseudo(value: string): string {
  return value.trim().toLowerCase();
}

export function validatePseudoFormat(pseudo: string): boolean {
  return PSEUDO_PATTERN.test(pseudo);
}

export function isReservedPseudo(pseudo: string): boolean {
  return RESERVED_PSEUDOS.has(pseudo);
}

export function workspaceDomain(pseudo: string): string {
  return `${pseudo}.${WORKSPACE_DOMAIN_SUFFIX}`;
}
