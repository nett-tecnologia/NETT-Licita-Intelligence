/** Configuração de autenticação lida do ambiente (somente servidor). ADR-026: login local, sem Keycloak. */
export type AuthConfig = {
  appUrl: URL;
  secureCookies: boolean;
};

export const SESSION_MAX_AGE_S = 8 * 60 * 60;
export const SESSION_IDLE_S = 30 * 60;

export function readAuthConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  const raw = env.APP_URL;
  if (!raw) throw new Error('APP_URL não configurada');
  const appUrl = new URL(raw);
  // AUTH_SECRET assina os hashes de IP/conta usados em auditoria e limite de tentativas.
  if (!env.AUTH_SECRET || env.AUTH_SECRET.length < 32) throw new Error('AUTH_SECRET deve ter pelo menos 32 caracteres');
  if (env.NODE_ENV === 'production' && appUrl.protocol !== 'https:') throw new Error('Em produção APP_URL deve usar https');
  return { appUrl, secureCookies: appUrl.protocol === 'https:' };
}

export const sessionCookieName = (cfg: Pick<AuthConfig, 'secureCookies'>) =>
  cfg.secureCookies ? '__Host-nett_session' : 'nett_session';
