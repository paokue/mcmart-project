import type { ConfigService } from '@nestjs/config';
import { normalizePhone } from '@talad/shared';
import type { Env } from '../../config/env.validation.js';

/**
 * The store-review test number (Google Play / App Store reviewers can't receive our SMS):
 * REVIEW_PHONE always gets the fixed code REVIEW_OTP and no SMS is sent. Off unless both are set.
 * Attempt limits, cooldown and the daily cap still apply.
 */
export function reviewLogin(config: ConfigService<Env, true>): { phone: string; code: string } | null {
  const phone = normalizePhone(config.get('REVIEW_PHONE', { infer: true }) ?? '');
  const code = config.get('REVIEW_OTP', { infer: true }) ?? '';
  return phone && code ? { phone, code } : null;
}
