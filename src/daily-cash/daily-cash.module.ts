import { Body, Controller, Get, Injectable, Post, Query } from '@nestjs/common';
import { DrawingType, PaymentMethod, RecordStatus } from '@prisma/client';
import { IsNumber, IsOptional, IsString, Min } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { resolveBusinessDate, toMoney } from '../common/nepal-time';

class OpeningCashDto {
  @IsNumber()
  @Min(0)
  openingCash: number;

  @IsOptional()
  @IsString()
  businessDate?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

class ClosingCashDto {
  @IsNumber()
  @Min(0)
  closingCash: number;

  @IsOptional()
  @IsString()
  businessDate?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

@Injectable()
export class DailyCashService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary(date?: string) {
    const businessDate = resolveBusinessDate(date);

    const [
      record,
      salesAgg,
      udharCashAgg,
      stockInCashAgg,
      supplierCashAgg,
      expenseCashAgg,
      drawingCashAgg,
    ] = await Promise.all([
      this.prisma.dailyCash.findUnique({ where: { businessDate } }),
      this.prisma.sale.aggregate({
        where: { businessDate, status: RecordStatus.ACTIVE },
        _sum: { cashPaid: true, onlinePaid: true, creditAmount: true, totalAmount: true },
      }),
      this.prisma.udharPayment.aggregate({
        where: { businessDate, status: RecordStatus.ACTIVE, method: PaymentMethod.CASH },
        _sum: { amount: true },
      }),
      this.prisma.stockIn.aggregate({
        where: { businessDate, status: RecordStatus.ACTIVE, paidMethod: PaymentMethod.CASH },
        _sum: { paidAmount: true },
      }),
      this.prisma.supplierPayment.aggregate({
        where: { businessDate, status: RecordStatus.ACTIVE, method: PaymentMethod.CASH },
        _sum: { amount: true },
      }),
      this.prisma.expense.aggregate({
        where: { businessDate, status: RecordStatus.ACTIVE, method: PaymentMethod.CASH },
        _sum: { amount: true },
      }),
      this.prisma.drawing.aggregate({
        where: { businessDate, status: RecordStatus.ACTIVE, type: DrawingType.CASH },
        _sum: { amount: true },
      }),
    ]);

    const openingCash = record ? toMoney(record.openingCash) : 0;
    const closingCash = record && record.closingCash !== null ? toMoney(record.closingCash) : null;
    const cashSales = toMoney(salesAgg._sum.cashPaid);
    const onlineSales = toMoney(salesAgg._sum.onlinePaid);
    const udharCashReceived = toMoney(udharCashAgg._sum.amount);
    const stockInCashPaid = toMoney(stockInCashAgg._sum.paidAmount);
    const supplierCashPaid = toMoney(supplierCashAgg._sum.amount);
    const expensesCash = toMoney(expenseCashAgg._sum.amount);
    const drawingsCash = toMoney(drawingCashAgg._sum.amount);

    const expectedCash = toMoney(
      openingCash +
        cashSales +
        udharCashReceived -
        stockInCashPaid -
        supplierCashPaid -
        expensesCash -
        drawingsCash,
    );

    const shortOrExtra = closingCash !== null ? toMoney(closingCash - expectedCash) : null;

    return {
      businessDate,
      hasRecord: Boolean(record),
      openingCash,
      cashSales,
      onlineSales,
      udharCashReceived,
      stockInCashPaid,
      supplierCashPaid,
      expensesCash,
      drawingsCash,
      expectedCash,
      closingCash,
      shortOrExtra,
      status:
        shortOrExtra === null
          ? 'OPEN'
          : shortOrExtra === 0
            ? 'EXACT'
            : shortOrExtra < 0
              ? 'SHORT'
              : 'EXTRA',
      notes: record?.notes ?? '',
      closedAt: record?.closedAt ?? null,
    };
  }

  async setOpening(dto: OpeningCashDto) {
    const businessDate = resolveBusinessDate(dto.businessDate);
    await this.prisma.dailyCash.upsert({
      where: { businessDate },
      create: {
        businessDate,
        openingCash: dto.openingCash,
        notes: (dto.notes || '').trim(),
      },
      update: {
        openingCash: dto.openingCash,
        ...(dto.notes !== undefined ? { notes: dto.notes.trim() } : {}),
      },
    });
    return this.getSummary(businessDate);
  }

  async setClosing(dto: ClosingCashDto) {
    const businessDate = resolveBusinessDate(dto.businessDate);
    await this.prisma.dailyCash.upsert({
      where: { businessDate },
      create: {
        businessDate,
        openingCash: 0,
        closingCash: dto.closingCash,
        closedAt: new Date(),
        notes: (dto.notes || '').trim(),
      },
      update: {
        closingCash: dto.closingCash,
        closedAt: new Date(),
        ...(dto.notes !== undefined ? { notes: dto.notes.trim() } : {}),
      },
    });
    return this.getSummary(businessDate);
  }

  async history() {
    const records = await this.prisma.dailyCash.findMany({
      orderBy: { businessDate: 'desc' },
      take: 30,
    });
    return Promise.all(records.map((r) => this.getSummary(r.businessDate)));
  }
}

@Controller('daily-cash')
export class DailyCashController {
  constructor(private readonly dailyCashService: DailyCashService) {}

  @Get()
  getSummary(@Query('date') date?: string) {
    return this.dailyCashService.getSummary(date);
  }

  @Get('history')
  history() {
    return this.dailyCashService.history();
  }

  @Post('opening')
  setOpening(@Body() dto: OpeningCashDto) {
    return this.dailyCashService.setOpening(dto);
  }

  @Post('closing')
  setClosing(@Body() dto: ClosingCashDto) {
    return this.dailyCashService.setClosing(dto);
  }
}
