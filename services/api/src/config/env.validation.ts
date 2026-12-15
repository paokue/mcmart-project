import { plainToInstance } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  MinLength,
  validateSync,
} from 'class-validator';

enum NodeEnv {
  Development = 'development',
  Production = 'production',
  Test = 'test',
}

class EnvironmentVariables {
  @IsEnum(NodeEnv)
  NODE_ENV: NodeEnv = NodeEnv.Development;

  @IsInt()
  @Min(0)
  @Max(65535)
  PORT: number = 4000;

  @IsString()
  @IsNotEmpty()
  DATABASE_URL: string;

  @IsString()
  @IsNotEmpty()
  REDIS_URL: string;

  @IsString()
  @MinLength(32)
  JWT_ACCESS_SECRET: string;

  @IsString()
  @MinLength(32)
  JWT_REFRESH_SECRET: string;

  /** Comma-separated list of allowed browser origins. */
  @IsString()
  CORS_ORIGINS: string = 'http://localhost:3000';

  /** Photo search: the local CLIP model indexes product photos and matches scans ("false" turns it off). */
  @IsOptional()
  @IsIn(['true', 'false'])
  IMAGE_SEARCH_ENABLED: 'true' | 'false' = 'true';

  /** Where the downloaded image model is cached (~90 MB, once). */
  @IsString()
  MODEL_CACHE_DIR: string = '.cache/models';

  /** Optional: Claude describes scanned photos so keyword matches add to the visual ones. */
  @IsOptional()
  @IsString()
  ANTHROPIC_API_KEY?: string;

  @IsString()
  ANTHROPIC_MODEL: string = 'claude-sonnet-5-5';

  /**
   * Optional: Google Cloud Speech-to-Text key for voice search, which then understands Lao and
   * English without the shopper choosing. Unset = browsers listen in one chosen language.
   */
  @IsOptional()
  @IsString()
  GOOGLE_SPEECH_API_KEY?: string;

  /** Cloudflare Turnstile secret: sign-in, SMS codes and password resets need a robot check. Unset = off. */
  @IsOptional()
  @IsString()
  TURNSTILE_SECRET_KEY?: string;

  /**
   * Shared with the storefront (its INTERNAL_API_KEY): its server then passes on each shopper's
   * IP, so rate limits and robot checks are per shopper rather than one for the whole site.
   */
  @IsOptional()
  @IsString()
  INTERNAL_API_KEY?: string;

  /**
   * Behind a reverse proxy (nginx, Docker): how many proxy hops to trust for the client's IP
   * (X-Forwarded-For), e.g. "1", or an Express value like "loopback". Unset = no proxy. Without
   * it every visitor appears to come from the proxy, sharing one rate limit.
   */
  @IsOptional()
  @IsString()
  TRUST_PROXY?: string;

  /** Admin console origin, for links in emails (password reset). */
  @IsString()
  ADMIN_APP_URL: string = 'http://localhost:5173';

  /** Seller Center origin, for `seller:` links in customers' push notifications. */
  @IsString()
  SHOP_APP_URL: string = 'http://localhost:5174';

  @IsOptional()
  @IsString()
  MEILI_URL?: string;

  @IsOptional()
  @IsString()
  MEILI_MASTER_KEY?: string;

  /** Bunny storage zone holding all uploads (layout: modules/media/storage-keys.ts). */
  @IsOptional()
  @IsString()
  BUNNY_STORAGE_ZONE?: string;

  /** The storage zone's password (FTP & API access), not the account API key. */
  @IsOptional()
  @IsString()
  BUNNY_API_KEY?: string;

  /** Storage API endpoint for the zone's primary region, e.g. sg.storage.bunnycdn.com. */
  @IsOptional()
  @IsString()
  BUNNY_BASE_HOSTNAME?: string;

  /** Pull zone URL that public media keys resolve against, e.g. https://<zone>.b-cdn.net. */
  @IsOptional()
  @IsString()
  BUNNY_CDN_HOST?: string;

  /** Telbiz SMS gateway (telbiz.la) for sign-in codes. Unset: codes are only logged. */
  @IsOptional()
  @IsString()
  TELBIZ_CLIENT_ID?: string;

  @IsOptional()
  @IsString()
  TELBIZ_SECRETKEY?: string;

  /** Store-review test number: always gets REVIEW_OTP, no SMS sent. Both unset: off. */
  @IsOptional()
  @IsString()
  REVIEW_PHONE?: string;

  @IsOptional()
  @Matches(/^\d{6}$/, { message: 'REVIEW_OTP must be 6 digits' })
  REVIEW_OTP?: string;

  /** OAuth client id(s) for "Sign in with Google"; comma-separated for web + mobile. */
  @IsOptional()
  @IsString()
  GOOGLE_CLIENT_ID?: string;

  /** Services id / bundle id(s) for "Sign in with Apple"; comma-separated. */
  @IsOptional()
  @IsString()
  APPLE_CLIENT_ID?: string;

  /**
   * Web Push (browser and PWA notifications). Generate a pair once with
   * `npx web-push generate-vapid-keys`; unset turns push off. Changing them drops every
   * browser's subscription.
   */
  @IsOptional()
  @IsString()
  VAPID_PUBLIC_KEY?: string;

  @IsOptional()
  @IsString()
  VAPID_PRIVATE_KEY?: string;

  /** Contact for push services, e.g. mailto:support@mcmart.app. */
  @IsString()
  VAPID_SUBJECT: string = 'mailto:support@mcmart.app';

  /**
   * Expo push (the phone app): an access token from expo.dev, needed only when the project has
   * "Enhanced security for push notifications" on. Unset = send without it.
   */
  @IsOptional()
  @IsString()
  EXPO_ACCESS_TOKEN?: string;

  /**
   * Outgoing email over SMTP (e.g. Gmail with an app password: smtp.gmail.com, 465). Unset
   * host: emails are only written to the log.
   */
  @IsOptional()
  @IsString()
  SMTP_HOST?: string;

  @IsInt()
  @Min(1)
  @Max(65535)
  SMTP_PORT: number = 465;

  @IsOptional()
  @IsString()
  SMTP_USER?: string;

  @IsOptional()
  @IsString()
  SMTP_PASS?: string;

  /** Sender shown on emails, e.g. "MC Mart <no-reply@mcmart.app>"; defaults to SMTP_USER. */
  @IsOptional()
  @IsString()
  SMTP_FROM?: string;

  /** Where new transfer orders are emailed for checking (comma-separated for several). */
  @IsOptional()
  @IsString()
  ADMIN_ORDER_EMAIL?: string;
}

export type Env = EnvironmentVariables;

export function validateEnv(config: Record<string, unknown>): Env {
  const validated = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(validated, { skipMissingProperties: false });
  if (errors.length > 0) {
    throw new Error(`Invalid environment:\n${errors.toString()}`);
  }
  return validated;
}
