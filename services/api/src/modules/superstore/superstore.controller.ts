import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Put, Query, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CUSTOMER_LIMITS, MEDIA_LIMITS, type SuperstoreSettings } from '@talad/shared';
import type { AdminUser, Customer } from '../../generated/prisma/client.js';
import { AdminAuthGuard, ClientIp, CurrentAdmin, Permission } from '../auth/admin-auth.guard.js';
import { CurrentCustomer, CustomerAuthGuard } from '../auth/customer-auth.guard.js';
import type { StoredObject } from '../media/storage.service.js';
import { AdminSuperstoreService } from './admin-superstore.service.js';
import {
  AdminProductsQuery,
  ApproveDto,
  ArrivingDto,
  BasketDto,
  BuyAgainDto,
  CancelDto,
  CartLineDto,
  ClaimDto,
  ClaimsQuery,
  DayQuery,
  HistoryQuery,
  LabelsQuery,
  DecideClaimDto,
  PackDto,
  PricesDto,
  PublishedDto,
  ProductDto,
  ProductsQuery,
  RedeliverDto,
  SettingsDto,
  SubscribeDto,
  SuperstorePlaceDto,
  SuperstoreQuoteDto,
  UpdateSubscriptionDto,
} from './superstore.dto.js';
import { SuperstoreService } from './superstore.service.js';

const image = (file: StoredObject) => new StreamableFile(file.body, { type: file.contentType, length: file.contentLength, disposition: 'inline' });
const uploadPhoto = FileInterceptor('file', { limits: { fileSize: CUSTOMER_LIMITS.qrMaxBytes * 3, files: 1 } });
const uploadImage = FileInterceptor('file', { limits: { fileSize: MEDIA_LIMITS.maxImageBytes, files: 1 } });

/** MC Superstore's public store page and product list. */
@ApiTags('superstore')
@Controller('superstore')
export class SuperstorePublicController {
  constructor(private readonly store: SuperstoreService) {}

  @Get()
  home() {
    return this.store.store();
  }

  @Get('products')
  products(@Query() q: ProductsQuery) {
    return this.store.products(q);
  }
}

/** A customer's Superstore basket, checkout, orders and weekly baskets. */
@ApiTags('superstore')
@ApiBearerAuth()
@UseGuards(CustomerAuthGuard)
@Controller('me/superstore')
export class SuperstoreController {
  constructor(private readonly store: SuperstoreService) {}

  @Patch('cart/:itemId')
  line(@CurrentCustomer() c: Customer, @Param('itemId', new ParseUUIDPipe()) id: string, @Body() dto: CartLineDto) {
    return this.store.updateLine(c.id, id, dto);
  }

  @Post('checkout/quote')
  @HttpCode(200)
  quote(@CurrentCustomer() c: Customer, @Body() dto: SuperstoreQuoteDto) {
    return this.store.quote(c.id, dto);
  }

  @Post('checkout')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  place(@CurrentCustomer() c: Customer, @Body() dto: SuperstorePlaceDto) {
    return this.store.place(c.id, dto);
  }

  @Get('orders/:number')
  order(@CurrentCustomer() c: Customer, @Param('number') number: string) {
    return this.store.order(c.id, number);
  }

  @Get('orders/:number/proof')
  async proof(@CurrentCustomer() c: Customer, @Param('number') number: string) {
    return image(await this.store.proof(c.id, number));
  }

  @Post('orders/:number/redeliver')
  @HttpCode(200)
  redeliver(@CurrentCustomer() c: Customer, @Param('number') number: string, @Body() dto: RedeliverDto) {
    return this.store.redeliver(c.id, number, dto);
  }

  /** Multipart field `file`: a photo for a freshness claim. */
  @Post('claim-photos')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(uploadPhoto)
  claimPhoto(@CurrentCustomer() c: Customer, @UploadedFile() file?: Express.Multer.File) {
    return this.store.uploadClaimPhoto(c.id, file);
  }

  @Post('orders/:number/claims')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  claim(@CurrentCustomer() c: Customer, @Param('number') number: string, @Body() dto: ClaimDto) {
    return this.store.claim(c.id, number, dto);
  }

  @Post('buy-again')
  @HttpCode(200)
  buyAgain(@CurrentCustomer() c: Customer, @Body() dto: BuyAgainDto) {
    return this.store.buyAgain(c.id, dto.number);
  }

  @Post('baskets/:id/add')
  @HttpCode(200)
  addBasket(@CurrentCustomer() c: Customer, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.store.addBasket(c.id, id);
  }

  @Get('subscriptions')
  subscriptions(@CurrentCustomer() c: Customer) {
    return this.store.subscriptions(c.id);
  }

  @Post('subscriptions')
  subscribe(@CurrentCustomer() c: Customer, @Body() dto: SubscribeDto) {
    return this.store.subscribe(c.id, dto);
  }

  @Patch('subscriptions/:id')
  updateSubscription(@CurrentCustomer() c: Customer, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateSubscriptionDto) {
    return this.store.updateSubscription(c.id, id, dto);
  }

  @Delete('subscriptions/:id')
  unsubscribe(@CurrentCustomer() c: Customer, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.store.unsubscribe(c.id, id);
  }

  @Post('subscriptions/:id/fill')
  @HttpCode(200)
  fill(@CurrentCustomer() c: Customer, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.store.fillFromSubscription(c.id, id);
  }
}

/** MC Superstore's back office: there's no Seller Center, MC Mart runs it from here. */
@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(AdminAuthGuard)
@Permission('superstore')
@Controller('admin/superstore')
export class AdminSuperstoreController {
  constructor(private readonly admin: AdminSuperstoreService) {}

  @Get('settings')
  settings() {
    return this.admin.settings();
  }

  @Put('settings')
  saveSettings(@CurrentAdmin() a: AdminUser, @Body() dto: SettingsDto, @ClientIp() ip: string) {
    return this.admin.saveSettings(a, dto.settings as unknown as SuperstoreSettings, ip);
  }

  @Get('products')
  products(@Query() q: AdminProductsQuery) {
    return this.admin.products({ q: q.q, categoryId: q.categoryId, status: q.status, page: q.page ?? 1, pageSize: q.pageSize ?? 50 });
  }

  @Post('products/images')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(uploadImage)
  productImage(@UploadedFile() file?: Express.Multer.File) {
    return this.admin.uploadProductImage(file);
  }

  @Put('prices')
  prices(@CurrentAdmin() a: AdminUser, @Body() dto: PricesDto, @ClientIp() ip: string) {
    return this.admin.setPrices(a, dto.rows, ip);
  }

  @Get('products/:id')
  product(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.admin.product(id);
  }

  @Post('products')
  createProduct(@CurrentAdmin() a: AdminUser, @Body() dto: ProductDto, @ClientIp() ip: string) {
    return this.admin.createProduct(a, dto, ip);
  }

  @Patch('products/:id/published')
  setPublished(@CurrentAdmin() a: AdminUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: PublishedDto, @ClientIp() ip: string) {
    return this.admin.setPublished(a, id, dto.published, ip);
  }

  @Put('products/:id')
  updateProduct(@CurrentAdmin() a: AdminUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: ProductDto, @ClientIp() ip: string) {
    return this.admin.updateProduct(a, id, dto, ip);
  }

  @Get('baskets')
  baskets() {
    return this.admin.baskets();
  }

  @Post('baskets/images')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(uploadImage)
  basketImage(@UploadedFile() file?: Express.Multer.File) {
    return this.admin.uploadBasketImage(file);
  }

  @Post('baskets')
  createBasket(@CurrentAdmin() a: AdminUser, @Body() dto: BasketDto, @ClientIp() ip: string) {
    return this.admin.saveBasket(a, null, dto, ip);
  }

  @Put('baskets/:id')
  updateBasket(@CurrentAdmin() a: AdminUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: BasketDto, @ClientIp() ip: string) {
    return this.admin.saveBasket(a, id, dto, ip);
  }

  @Delete('baskets/:id')
  deleteBasket(@CurrentAdmin() a: AdminUser, @Param('id', new ParseUUIDPipe()) id: string, @ClientIp() ip: string) {
    return this.admin.deleteBasket(a, id, ip);
  }

  @Get('buying-list')
  buyingList(@Query() q: DayQuery) {
    return this.admin.buyingList(q.day);
  }

  @Get('deliveries')
  deliveries(@Query() q: DayQuery) {
    return this.admin.deliveries(q.day, q.slotId);
  }

  @Get('labels')
  labels(@Query() q: LabelsQuery) {
    return this.admin.labels(q);
  }

  @Get('history')
  history(@Query() q: HistoryQuery) {
    return this.admin.history(q.result, q.q?.trim() || undefined, q.page ?? 1, q.pageSize ?? 20);
  }

  @Get('orders/:number')
  order(@Param('number') number: string) {
    return this.admin.order(number);
  }

  @Post('orders/:number/pack')
  @HttpCode(200)
  pack(@CurrentAdmin() a: AdminUser, @Param('number') number: string, @Body() dto: PackDto, @ClientIp() ip: string) {
    return this.admin.pack(a, number, dto.items, ip);
  }

  @Post('orders/:number/out')
  @HttpCode(200)
  out(@CurrentAdmin() a: AdminUser, @Param('number') number: string) {
    return this.admin.out(a, number);
  }

  @Post('orders/:number/arriving')
  @HttpCode(200)
  arriving(@CurrentAdmin() a: AdminUser, @Param('number') number: string, @Body() dto: ArrivingDto) {
    return this.admin.arriving(a, number, dto.minutes);
  }

  /** Multipart, optional field `file`: the photo taken at the door. */
  @Post('orders/:number/delivered')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(uploadImage)
  delivered(@CurrentAdmin() a: AdminUser, @Param('number') number: string, @UploadedFile() file?: Express.Multer.File) {
    return this.admin.delivered(a, number, file);
  }

  @Post('orders/:number/not-home')
  @HttpCode(200)
  notHome(@CurrentAdmin() a: AdminUser, @Param('number') number: string) {
    return this.admin.notHome(a, number);
  }

  @Post('orders/:number/redelivery')
  @HttpCode(200)
  redelivery(@CurrentAdmin() a: AdminUser, @Param('number') number: string, @Body() dto: ApproveDto, @ClientIp() ip: string) {
    return this.admin.redeliveryPayment(a, number, dto.approve, ip);
  }

  @Get('orders/:number/redelivery-slip')
  async redeliverySlip(@Param('number') number: string) {
    return image(await this.admin.redeliverySlip(number));
  }

  @Get('orders/:number/proof')
  async proof(@Param('number') number: string) {
    return image(await this.admin.proof(number));
  }

  @Post('orders/:number/cancel')
  @HttpCode(200)
  cancel(@CurrentAdmin() a: AdminUser, @Param('number') number: string, @Body() dto: CancelDto, @ClientIp() ip: string) {
    return this.admin.cancel(a, number, dto.reason, ip);
  }

  @Get('claims')
  claims(@Query() q: ClaimsQuery) {
    return this.admin.claims(q.status, q.page ?? 1, q.pageSize ?? 20);
  }

  @Get('claims/:id/photos/:index')
  async claimPhoto(@Param('id', new ParseUUIDPipe()) id: string, @Param('index', ParseIntPipe) index: number) {
    return image(await this.admin.claimPhoto(id, index));
  }

  @Post('claims/:id/decide')
  @HttpCode(200)
  decide(@CurrentAdmin() a: AdminUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: DecideClaimDto, @ClientIp() ip: string) {
    return this.admin.decideClaim(a, id, dto, ip);
  }

  @Get('subscriptions')
  subscriptions(@Query() q: ClaimsQuery) {
    return this.admin.subscriptions(q.page ?? 1, q.pageSize ?? 50);
  }
}
