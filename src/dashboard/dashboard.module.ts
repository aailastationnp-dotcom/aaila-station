import { Controller, Get, Injectable, Query, Res } from '@nestjs/common';
import { RecordStatus } from '@prisma/client';
import { Response } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { formatNepalDateTime, getNepalDate, NEPAL_TZ, resolveBusinessDate, toMoney } from '../common/nepal-time';
import { serializeItem } from '../common/stock.util';
import { DailyCashService } from '../daily-cash/daily-cash.module';
import { SuppliersService } from '../suppliers/suppliers.module';
import { CustomersService } from '../customers/customers.module';
import { Public } from '../auth/public.decorator';

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dailyCashService: DailyCashService,
    private readonly suppliersService: SuppliersService,
    private readonly customersService: CustomersService,
  ) {}

  async getTodaySummary(date?: string) {
    const businessDate = resolveBusinessDate(date);

    const [
      salesAgg,
      lossesAgg,
      expensesAgg,
      expensesCashAgg,
      expensesOnlineAgg,
      udharOnlineAgg,
      drawingsAgg,
      items,
      dailyCash,
      customers,
      suppliers,
    ] = await Promise.all([
      this.prisma.sale.aggregate({
        where: { businessDate, status: RecordStatus.ACTIVE },
        _count: { id: true },
        _sum: {
          totalAmount: true,
          cashPaid: true,
          onlinePaid: true,
          creditAmount: true,
          totalProfit: true,
        },
      }),
      this.prisma.stockLoss.aggregate({
        where: { businessDate, status: RecordStatus.ACTIVE },
        _sum: { totalLoss: true },
      }),
      this.prisma.expense.aggregate({
        where: { businessDate, status: RecordStatus.ACTIVE },
        _count: { id: true },
        _sum: { amount: true },
      }),
      this.prisma.expense.aggregate({
        where: { businessDate, status: RecordStatus.ACTIVE, method: 'CASH' },
        _sum: { amount: true },
      }),
      this.prisma.expense.aggregate({
        where: { businessDate, status: RecordStatus.ACTIVE, method: 'ONLINE' },
        _sum: { amount: true },
      }),
      this.prisma.udharPayment.aggregate({
        where: { businessDate, status: RecordStatus.ACTIVE, method: 'ONLINE' },
        _sum: { amount: true },
      }),
      this.prisma.drawing.aggregate({
        where: { businessDate, status: RecordStatus.ACTIVE },
        _sum: { amount: true },
      }),
      this.prisma.item.findMany({
        where: { active: true },
        orderBy: [{ section: 'asc' }, { stockQty: 'asc' }],
      }),
      this.dailyCashService.getSummary(businessDate),
      this.customersService.list(false),
      this.suppliersService.list(false),
    ]);

    const todaySales = toMoney(salesAgg._sum.totalAmount);
    const cashSales = toMoney(salesAgg._sum.cashPaid);
    const onlineSales = toMoney(salesAgg._sum.onlinePaid);
    const udharSales = toMoney(salesAgg._sum.creditAmount);
    const udharOnlineReceived = toMoney(udharOnlineAgg._sum.amount);
    const grossProfit = toMoney(salesAgg._sum.totalProfit);
    const lossAmount = toMoney(lossesAgg._sum.totalLoss);
    const expensesTotal = toMoney(expensesAgg._sum.amount);
    const expensesCash = toMoney(expensesCashAgg._sum.amount);
    const expensesOnline = toMoney(expensesOnlineAgg._sum.amount);
    const drawingsTotal = toMoney(drawingsAgg._sum.amount);
    const netProfit = toMoney(grossProfit - lossAmount - expensesTotal);

    const totalUdhar = toMoney(
      customers.reduce((sum, c) => sum + Math.max(0, c.balance), 0),
    );
    const totalSupplierOwed = toMoney(
      suppliers.reduce((sum, s) => sum + Math.max(0, s.owed), 0),
    );

    const lowStockItems = items.map(serializeItem).filter((i) => i.isLowStock);

    return {
      businessDate,
      nepalNow: formatNepalDateTime(),
      timezone: NEPAL_TZ,
      currency: 'NPR',
      totalItemsCount: items.length,
      sales: {
        count: salesAgg._count.id,
        total: todaySales,
        cash: cashSales,
        online: onlineSales,
        udhar: udharSales,
      },
      payments: {
        cashSales,
        onlineSales,
        udharSales,
        udharCashReceived: dailyCash.udharCashReceived,
        udharOnlineReceived,
        totalCashIn: toMoney(cashSales + dailyCash.udharCashReceived),
        totalOnlineIn: toMoney(onlineSales + udharOnlineReceived),
      },
      expenses: {
        count: expensesAgg._count.id,
        total: expensesTotal,
        cash: expensesCash,
        online: expensesOnline,
      },
      profit: {
        gross: grossProfit,
        loss: lossAmount,
        expenses: expensesTotal,
        net: netProfit,
      },
      drawingsTotal,
      cash: dailyCash,
      udhar: {
        totalOwed: totalUdhar,
        customerCount: customers.filter((c) => c.balance > 0).length,
      },
      suppliers: {
        totalOwed: totalSupplierOwed,
        supplierCount: suppliers.filter((s) => s.owed > 0).length,
      },
      lowStockItems,
    };
  }

  async exportBackupJson() {
    const [
      items,
      suppliers,
      stockIns,
      supplierPayments,
      customers,
      sales,
      udharPayments,
      stockLosses,
      expenses,
      drawings,
      dailyCash,
    ] = await Promise.all([
      this.prisma.item.findMany({ orderBy: { id: 'asc' } }),
      this.prisma.supplier.findMany({ orderBy: { id: 'asc' } }),
      this.prisma.stockIn.findMany({ include: { lines: true }, orderBy: { id: 'asc' } }),
      this.prisma.supplierPayment.findMany({ orderBy: { id: 'asc' } }),
      this.prisma.customer.findMany({ orderBy: { id: 'asc' } }),
      this.prisma.sale.findMany({ include: { lines: true }, orderBy: { id: 'asc' } }),
      this.prisma.udharPayment.findMany({ orderBy: { id: 'asc' } }),
      this.prisma.stockLoss.findMany({ orderBy: { id: 'asc' } }),
      this.prisma.expense.findMany({ orderBy: { id: 'asc' } }),
      this.prisma.drawing.findMany({ orderBy: { id: 'asc' } }),
      this.prisma.dailyCash.findMany({ orderBy: { id: 'asc' } }),
    ]);

    return {
      app: 'Aaila Station',
      exportedAt: new Date().toISOString(),
      nepalDate: getNepalDate(),
      data: {
        items,
        suppliers,
        stockIns,
        supplierPayments,
        customers,
        sales,
        udharPayments,
        stockLosses,
        expenses,
        drawings,
        dailyCash,
      },
    };
  }
}

@Controller()
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @Public()
  @Get('health')
  health() {
    return {
      ok: true,
      app: 'Aaila Station',
      nepalDate: getNepalDate(),
      timezone: NEPAL_TZ,
    };
  }

  @Get('dashboard/today')
  today(@Query('date') date?: string) {
    return this.dashboardService.getTodaySummary(date);
  }

  @Get('backup/export')
  async exportBackup(@Res() res: Response) {
    const payload = await this.dashboardService.exportBackupJson();
    const filename = `aaila-station-backup-${getNepalDate()}.json`;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(JSON.stringify(payload, null, 2));
  }
}
