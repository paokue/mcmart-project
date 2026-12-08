import { MAX_PAYMENT_SLIPS, SUPERSTORE_RULES } from '@talad/shared';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  Equals,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class ProductsQuery {
  @IsOptional() @IsUUID('7') categoryId?: string;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(60) pageSize?: number;
}

export class CartLineDto {
  @IsOptional() @IsString() @MaxLength(SUPERSTORE_RULES.noteMax) note?: string | null;
  @IsOptional() @IsBoolean() substitute?: boolean;
}

export class SuperstoreQuoteDto {
  @IsOptional() @IsUUID('7') addressId?: string;
  @IsOptional() @Matches(DAY) day?: string;
  @IsOptional() @IsString() @MaxLength(40) slotId?: string;
}

export class SuperstorePlaceDto {
  @IsUUID('7') addressId!: string;
  @Matches(DAY) day!: string;
  @IsString() @MaxLength(40) slotId!: string;
  @IsOptional() @IsLatitude() latitude?: number;
  @IsOptional() @IsLongitude() longitude?: number;
  @IsNumber() @Min(0) expectedTotal!: number;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_PAYMENT_SLIPS) @IsString({ each: true }) @MaxLength(300, { each: true }) slipKeys!: string[];
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  @IsBoolean() @Equals(true) acceptTerms!: boolean;
}

export class RedeliverDto {
  @Matches(DAY) day!: string;
  @IsString() @MaxLength(40) slotId!: string;
  @IsString() @MaxLength(300) slipKey!: string;
}

export class ClaimDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsUUID('7', { each: true }) itemIds!: string[];
  @IsString() @MaxLength(SUPERSTORE_RULES.claimReasonMax) reason!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(SUPERSTORE_RULES.claimMaxPhotos) @IsString({ each: true }) @MaxLength(300, { each: true }) photoKeys!: string[];
}

export class BuyAgainDto {
  @IsOptional() @IsString() @MaxLength(40) number?: string;
}

export class SubscribeDto {
  @IsInt() @Min(0) @Max(6) weekday!: number;
  @IsString() @MaxLength(40) slotId!: string;
}

export class UpdateSubscriptionDto {
  @IsOptional() @IsInt() @Min(0) @Max(6) weekday?: number;
  @IsOptional() @IsString() @MaxLength(40) slotId?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

// ─── Admin ────────────────────────────────────────────────────────────────

export class SettingsDto {
  /** Cleaned by parseSuperstoreSettings (bad parts fall back to the defaults). */
  @IsObject() settings!: Record<string, unknown>;
}

export class AdminProductsQuery {
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsUUID('7') categoryId?: string;
  @IsOptional() @IsIn(['published', 'hidden']) status?: 'published' | 'hidden';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) pageSize?: number;
}

class GroupTierDto {
  @IsInt() @Min(2) @Max(1_000_000) minQuantity!: number;
  @IsNumber() @Min(1) price!: number;
}

export class ProductDto {
  @IsString() @MaxLength(200) name!: string;
  @IsOptional() @IsString() @MaxLength(5000) description?: string | null;
  @IsUUID('7') categoryId!: string;
  @IsUUID('7') unitId!: string;
  @IsNumber() @Min(1) @Max(100_000_000) price!: number;
  @IsOptional() @IsNumber() @Min(0) compareAtPrice?: number | null;
  @IsBoolean() soldByWeight!: boolean;
  @IsBoolean() keepCold!: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000) rewardPoints?: number;
  @IsArray() @ArrayMaxSize(SUPERSTORE_RULES.maxGroupTiers) @ValidateNested({ each: true }) @Type(() => GroupTierDto) groupTiers!: GroupTierDto[];
  @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @MaxLength(300, { each: true }) images!: string[];
  @IsBoolean() published!: boolean;
}

class PriceRowDto {
  @IsUUID('7') id!: string;
  @IsNumber() @Min(1) @Max(100_000_000) price!: number;
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000) rewardPoints?: number;
}

export class PublishedDto {
  @IsBoolean() published!: boolean;
}

export class PricesDto {
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => PriceRowDto) rows!: PriceRowDto[];
}

class ItemDto {
  @IsUUID('7') productId!: string;
  @IsInt() @Min(1) @Max(999) quantity!: number;
}

export class BasketDto {
  @IsString() @MaxLength(120) name!: string;
  @IsOptional() @IsString() @MaxLength(120) nameEn?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) description?: string | null;
  @IsOptional() @IsString() @MaxLength(300) imageKey?: string | null;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(SUPERSTORE_RULES.basketMaxItems) @ValidateNested({ each: true }) @Type(() => ItemDto) items!: ItemDto[];
  @IsBoolean() isActive!: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(1000) sortOrder?: number;
}

export class DayQuery {
  @Matches(DAY) day!: string;
  @IsOptional() @IsString() @MaxLength(40) slotId?: string;
}

class PackLineDto {
  @IsUUID('7') id!: string;
  @IsOptional() @IsNumber() @Min(0) @Max(100_000) packedQuantity?: number;
  @IsOptional() @IsBoolean() soldOut?: boolean;
  @IsOptional() @IsString() @MaxLength(120) substituteName?: string;
}

export class LabelsQuery {
  @IsOptional() @Matches(DAY) day?: string;
  @IsOptional() @IsString() @MaxLength(40) slotId?: string;
  @IsOptional() @IsString() @MaxLength(40) number?: string;
}

export class PackDto {
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => PackLineDto) items!: PackLineDto[];
}

export class ArrivingDto {
  @IsInt() @Min(1) @Max(120) minutes!: number;
}

export class ApproveDto {
  @IsBoolean() approve!: boolean;
}

export class CancelDto {
  @IsString() @MaxLength(300) reason!: string;
}

export class ClaimsQuery {
  @IsOptional() @IsIn(['OPEN', 'APPROVED', 'REJECTED']) status?: 'OPEN' | 'APPROVED' | 'REJECTED';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class HistoryQuery {
  @IsOptional() @IsIn(['success', 'cancelled', 'failed', 'refunded']) result?: SuperstoreResult;
  @IsOptional() @IsString() @MaxLength(40) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export type SuperstoreResult = 'success' | 'cancelled' | 'failed' | 'refunded';

export class DecideClaimDto {
  @IsBoolean() approve!: boolean;
  @IsOptional() @IsNumber() @Min(0) amount?: number;
  @IsOptional() @IsString() @MaxLength(500) note?: string | null;
}
