import type { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';
import type { Env } from '../../config/env.validation.js';
import { reviewLogin } from './review-login.js';

const config = (env: Partial<Env>) => ({ get: (key: keyof Env) => env[key] }) as unknown as ConfigService<Env, true>;

describe('reviewLogin', () => {
  it('is off unless both settings are present', () => {
    expect(reviewLogin(config({}))).toBeNull();
    expect(reviewLogin(config({ REVIEW_PHONE: '2099999999' }))).toBeNull();
    expect(reviewLogin(config({ REVIEW_OTP: '246810' }))).toBeNull();
  });

  it('normalizes the number the way sign-in does', () => {
    expect(reviewLogin(config({ REVIEW_PHONE: '020 9999 9999', REVIEW_OTP: '246810' }))).toEqual({
      phone: '+8562099999999',
      code: '246810',
    });
  });

  it('ignores a number that is not a Lao mobile', () => {
    expect(reviewLogin(config({ REVIEW_PHONE: '12345', REVIEW_OTP: '246810' }))).toBeNull();
  });
});
