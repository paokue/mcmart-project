import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CartModule } from '../cart/cart.module.js';
import { MediaModule } from '../media/media.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { AdminSuperstoreService } from './admin-superstore.service.js';
import { SuperstoreCore } from './superstore-core.service.js';
import { AdminSuperstoreController, SuperstoreController, SuperstorePublicController } from './superstore.controller.js';
import { SuperstoreJobsService } from './superstore-jobs.service.js';
import { SuperstoreService } from './superstore.service.js';

/** MC Superstore: MC Mart's own fresh-food shop, with its own checkout and back office. */
@Module({
  imports: [AuthModule, CartModule, MediaModule, NotificationsModule, OrdersModule],
  controllers: [SuperstorePublicController, SuperstoreController, AdminSuperstoreController],
  providers: [SuperstoreCore, SuperstoreService, AdminSuperstoreService, SuperstoreJobsService],
  exports: [SuperstoreCore],
})
export class SuperstoreModule {}
