import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { RecordStatus, UnitType } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsEnum, IsInt, IsNumber, IsOptional, IsString, Min, ValidateNested } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { resolveBusinessDate, toMoney } from '../common/nepal-time';
import { deductItemStock, restoreItemStock } from '../common/stock.util';

class SaleLineDto {
  @IsInt()
  itemId: number;

  @IsEnum(UnitType)
  saleUnit: UnitType;

  @IsInt()
  @Min(1)
  quantity: number;
}

class CreateSaleDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => SaleLineDto)
  lines: SaleLineDto[];

  @IsOptional()
  @IsNumber()
  @Min(0)
  cashPaid?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  onlinePaid?: number;

  @IsOptional()
  @IsInt()
  customerId?: number;

  @IsOptional()
  @IsString()
  businessDate?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}

class CancelDto {
  @IsOptional()
  @IsString()
  reason?: string;
}

@Injectable()
export class SalesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(date?: string, limit = 150) {
    const sales = await this.prisma.sale.findMany({
      where: date ? { businessDate: date } : {},
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 500),
      include: {
        customer: { select: { id: true, name: true } },
        lines: {
          include: {
            item: {
              select: {
                id: true,
                name: true,
                brand: true,
                size: true,
                section: true,
                unitType: true,
              },
            },
          },
        },
      },
    });

    return sales.map((s) => ({
      ...s,
      totalAmount: toMoney(s.totalAmount),
      cashPaid: toMoney(s.cashPaid),
      onlinePaid: toMoney(s.onlinePaid),
      creditAmount: toMoney(s.creditAmount),
      totalCost: toMoney(s.totalCost),
      totalProfit: toMoney(s.totalProfit),
      lines: s.lines.map((l) => ({
        ...l,
        unitPrice: toMoney(l.unitPrice),
        unitCost: toMoney(l.unitCost),
        lineTotal: toMoney(l.lineTotal),
        lineCost: toMoney(l.lineCost),
        lineProfit: toMoney(l.lineProfit),
      })),
    }));
  }

  async create(dto: CreateSaleDto) {
    const businessDate = resolveBusinessDate(dto.businessDate);

    return this.prisma.$transaction(async (tx) => {
      let totalAmount = 0;
      let totalCost = 0;
      const preparedLines: Array<{
        itemId: number;
        saleUnit: UnitType;
        quantity: number;
        unitPrice: number;
        unitCost: number;
        lineTotal: number;
        lineCost: number;
        lineProfit: number;
      }> = [];
      const boxOpenedAlerts: Array<{
        itemId: number;
        itemName: string;
        openedBoxes: number;
        sticksLeft: number;
      }> = [];

      for (const line of dto.lines) {
        const result = await deductItemStock(tx, line.itemId, line.saleUnit, line.quantity);
        const lineTotal = toMoney(result.unitPrice * line.quantity);
        const lineCost = toMoney(result.unitCost * line.quantity);
        const lineProfit = toMoney(lineTotal - lineCost);

        totalAmount += lineTotal;
        totalCost += lineCost;

        preparedLines.push({
          itemId: line.itemId,
          saleUnit: line.saleUnit,
          quantity: line.quantity,
          unitPrice: result.unitPrice,
          unitCost: result.unitCost,
          lineTotal,
          lineCost,
          lineProfit,
        });

        if (result.openedBoxes > 0) {
          boxOpenedAlerts.push({
            itemId: result.item.id,
            itemName: result.item.name,
            openedBoxes: result.openedBoxes,
            sticksLeft: result.openSticksAfter,
          });
        }
      }

      totalAmount = toMoney(totalAmount);
      totalCost = toMoney(totalCost);
      const totalProfit = toMoney(totalAmount - totalCost);

      // Default to full cash payment if caller didn't specify split payment.
      let cashPaid = dto.cashPaid !== undefined ? toMoney(dto.cashPaid) : undefined;
      let onlinePaid = dto.onlinePaid !== undefined ? toMoney(dto.onlinePaid) : 0;
      if (cashPaid === undefined) {
        cashPaid = toMoney(Math.max(0, totalAmount - onlinePaid));
      }

      const paidTotal = toMoney(cashPaid + onlinePaid);
      if (paidTotal > totalAmount + 0.001) {
        throw new BadRequestException(
          `Paid amount (Rs ${paidTotal}) is more than total bill (Rs ${totalAmount}).`,
        );
      }

      const creditAmount = toMoney(Math.max(0, totalAmount - paidTotal));
      if (creditAmount > 0 && !dto.customerId) {
        throw new BadRequestException(
          `Rs ${creditAmount} is unpaid (Udhar). Please select a customer.`,
        );
      }

      if (dto.customerId) {
        const customer = await tx.customer.findUnique({ where: { id: dto.customerId } });
        if (!customer) throw new NotFoundException(`Customer #${dto.customerId} not found.`);
      }

      const sale = await tx.sale.create({
        data: {
          businessDate,
          customerId: dto.customerId ?? null,
          totalAmount,
          cashPaid,
          onlinePaid,
          creditAmount,
          totalCost,
          totalProfit,
          notes: (dto.notes || '').trim(),
          lines: { create: preparedLines },
        },
        include: {
          customer: { select: { id: true, name: true } },
          lines: { include: { item: { select: { id: true, name: true, section: true } } } },
        },
      });

      return {
        ...sale,
        totalAmount: toMoney(sale.totalAmount),
        cashPaid: toMoney(sale.cashPaid),
        onlinePaid: toMoney(sale.onlinePaid),
        creditAmount: toMoney(sale.creditAmount),
        totalCost: toMoney(sale.totalCost),
        totalProfit: toMoney(sale.totalProfit),
        lines: sale.lines.map((l) => ({
          ...l,
          unitPrice: toMoney(l.unitPrice),
          unitCost: toMoney(l.unitCost),
          lineTotal: toMoney(l.lineTotal),
          lineCost: toMoney(l.lineCost),
          lineProfit: toMoney(l.lineProfit),
        })),
        boxOpenedAlerts,
      };
    });
  }

  async cancel(id: number, reason = '') {
    return this.prisma.$transaction(async (tx) => {
      const sale = await tx.sale.findUnique({
        where: { id },
        include: { lines: true },
      });
      if (!sale) throw new NotFoundException(`Sale #${id} not found.`);
      if (sale.status === RecordStatus.CANCELLED) {
        throw new BadRequestException('This sale is already cancelled.');
      }

      for (const line of sale.lines) {
        await restoreItemStock(tx, line.itemId, line.saleUnit, line.quantity);
      }

      const updated = await tx.sale.update({
        where: { id },
        data: {
          status: RecordStatus.CANCELLED,
          cancelledAt: new Date(),
          cancelReason: reason.trim() || 'Cancelled by owner',
        },
      });
      return {
        ...updated,
        totalAmount: toMoney(updated.totalAmount),
      };
    });
  }
}

@Controller('sales')
export class SalesController {
  constructor(private readonly salesService: SalesService) {}

  @Get()
  list(@Query('date') date?: string) {
    return this.salesService.list(date);
  }

  @Post()
  create(@Body() dto: CreateSaleDto) {
    return this.salesService.create(dto);
  }

  @Post(':id/cancel')
  cancel(@Param('id', ParseIntPipe) id: number, @Body() dto: CancelDto) {
    return this.salesService.cancel(id, dto.reason);
  }
}
