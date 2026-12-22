import { DEFAULT_SITE_SETTINGS, siteSettingsSchema, type SiteSettings } from '@crm/contracts';
import type { Prisma } from '@crm/db';

export interface SiteSettingsVersion {
  version: number;
  settings: SiteSettings;
  updatedAt: Date | null;
}

/**
 * The settings in force: the highest saved version, or the defaults before the first save.
 * Stored settings are parsed again so that fields added later get their default.
 *
 * Stored settings that no longer parse throw, so the admin form never shows defaults that the
 * next save would write over the real values. The public site and the mailer pass
 * `strict: false` and fall back to the defaults instead of going down.
 */
export async function loadSiteSettings(
  tx: Prisma.TransactionClient,
  { strict = true }: { strict?: boolean } = {},
): Promise<SiteSettingsVersion> {
  const latest = await tx.siteSettingsVersion.findFirst({ orderBy: { version: 'desc' } });
  if (!latest) return { version: 0, settings: DEFAULT_SITE_SETTINGS, updatedAt: null };
  const parsed = siteSettingsSchema.safeParse(latest.settings);
  if (!parsed.success && strict) {
    throw new Error(`Saved website settings version ${latest.version} no longer parse`);
  }
  return {
    version: latest.version,
    settings: parsed.success ? parsed.data : DEFAULT_SITE_SETTINGS,
    updatedAt: latest.createdAt,
  };
}
