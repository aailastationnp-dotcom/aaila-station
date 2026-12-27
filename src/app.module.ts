import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { PrismaModule } from './prisma/prisma.module';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { AuthGuard } from './auth/auth.guard';
import { ItemsController, ItemsService } from './items/items.module';
import { SuppliersController, SuppliersService } from './suppliers/suppliers.module';
import { StockInController, StockInService } from './stock-in/stock-in.module';
import { CustomersController, CustomersService } from './customers/customers.module';
import { SalesController, SalesService } from './sales/sales.module';
import { LossesController, LossesService } from './losses/losses.module';
import { ExpensesController, ExpensesService } from './expenses/expenses.module';
import { DrawingsController, DrawingsService } from './drawings/drawings.module';
import { DailyCashController, DailyCashService } from './daily-cash/daily-cash.module';
import { DashboardController, DashboardService } from './dashboard/dashboard.module';

@Module({
  imports: [PrismaModule],
  controllers: [
    AuthController,
    ItemsController,
    SuppliersController,
    StockInController,
    CustomersController,
    SalesController,
    LossesController,
    ExpensesController,
    DrawingsController,
    DailyCashController,
    DashboardController,
  ],
  providers: [
    AuthService,
    ItemsService,
    SuppliersService,
    StockInService,
    CustomersService,
    SalesService,
    LossesService,
    ExpensesService,
    DrawingsService,
    DailyCashService,
    DashboardService,
    {
      provide: APP_GUARD,
      useClass: AuthGuard,
    },
  ],
})
export class AppModule {}
