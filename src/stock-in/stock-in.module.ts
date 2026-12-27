import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { PaymentMethod, RecordStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsEnum, IsInt, IsNumber, IsOptional, IsString, Min, ValidateNested } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { resolveBusinessDate, toMoney } from '../common/nepal-time';

class StockInLineDto {
  @IsInt()
  itemId: number;

  @IsInt()
  @Min(1)
  quantity: number;

  @IsNumber()
  @Min(0)
  buyingPrice: number;
}

class CreateStockInDto {
  @IsInt()
  supplierId: number;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => StockInLineDto)
  lines: StockInLineDto[];

  @IsOptional()
  @IsNumber()
  @Min(0)
  paidAmount?: number;

  @IsOptional()
  @IsEnum(PaymentMethod)
  paidMethod?: PaymentMethod;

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
export class StockInService {
  constructor(private readonly prisma: PrismaService) {}

  async list(date?: string, limit = 100) {
    const records = await this.prisma.stockIn.findMany({
      where: date ? { businessDate: date } : {},
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 300),
      include: {
        supplier: { select: { id: true, name: true } },
        lines: {
          include: {
            item: { select: { id: true, name: true, brand: true, size: true, section: true, unitType: true } },
          },
        },
      },
    });

    return records.map((r) => ({
      ...r,
      totalAmount: toMoney(r.totalAmount),
      paidAmount: toMoney(r.paidAmount),
      unpaidAmount: toMoney(toMoney(r.totalAmount) - toMoney(r.paidAmount)),
      lines: r.lines.map((l) => ({
        ...l,
        buyingPrice: toMoney(l.buyingPrice),
        lineTotal: toMoney(l.lineTotal),
      })),
    }));
  }

  async create(dto: CreateStockInDto) {
    const businessDate = resolveBusinessDate(dto.businessDate);

    return this.prisma.$transaction(async (tx) => {
      const supplier = await tx.supplier.findUnique({ where: { id: dto.supplierId } });
      if (!supplier) throw new NotFoundException(`Supplier #${dto.supplierId} not found.`);

      let totalAmount = 0;
      const preparedLines: Array<{
        itemId: number;
        quantity: number;
        buyingPrice: number;
        lineTotal: number;
      }> = [];

      for (const line of dto.lines) {
        await tx.$queryRaw`SELECT id FROM "Item" WHERE id = ${line.itemId} FOR UPDATE`;
        const item = await tx.item.findUnique({ where: { id: line.itemId } });
        if (!item) throw new NotFoundException(`Item #${line.itemId} not found.`);

        const buyingPrice = toMoney(line.buyingPrice);
        const lineTotal = toMoney(buyingPrice * line.quantity);
        totalAmount += lineTotal;

        preparedLines.push({
          itemId: line.itemId,
          quantity: line.quantity,
          buyingPrice,
          lineTotal,
        });

        await tx.item.update({
          where: { id: item.id },
          data: {
            stockQty: item.stockQty + line.quantity,
            buyingPrice,
          },
        });
      }

      totalAmount = toMoney(totalAmount);
      const paidAmount = toMoney(dto.paidAmount ?? 0);
      if (paidAmount > totalAmount) {
        throw new BadRequestException(
          `Paid amount (Rs ${paidAmount}) cannot be more than total bill (Rs ${totalAmount}).`,
        );
      }

      const created = await tx.stockIn.create({
        data: {
          supplierId: dto.supplierId,
          businessDate,
          totalAmount,
          paidAmount,
          paidMethod: dto.paidMethod ?? PaymentMethod.CASH,
          notes: (dto.notes || '').trim(),
          lines: { create: preparedLines },
        },
        include: {
          supplier: { select: { id: true, name: true } },
          lines: {
            include: { item: { select: { id: true, name: true, section: true, unitType: true } } },
          },
        },
      });

      return {
        ...created,
        totalAmount: toMoney(created.totalAmount),
        paidAmount: toMoney(created.paidAmount),
        unpaidAmount: toMoney(totalAmount - paidAmount),
        lines: created.lines.map((l) => ({
          ...l,
          buyingPrice: toMoney(l.buyingPrice),
          lineTotal: toMoney(l.lineTotal),
        })),
      };
    });
  }

  async cancel(id: number, reason = '') {
    return this.prisma.$transaction(async (tx) => {
      const record = await tx.stockIn.findUnique({
        where: { id },
        include: { lines: true },
      });
      if (!record) throw new NotFoundException(`Stock In #${id} not found.`);
      if (record.status === RecordStatus.CANCELLED) {
        throw new BadRequestException('This Stock In entry is already cancelled.');
      }

      for (const line of record.lines) {
        await tx.$queryRaw`SELECT id FROM "Item" WHERE id = ${line.itemId} FOR UPDATE`;
        const item = await tx.item.findUnique({ where: { id: line.itemId } });
        if (!item) continue;
        if (item.stockQty < line.quantity) {
          throw new BadRequestException(
            `Cannot cancel: "${item.name}" only has ${item.stockQty} left, less than ${line.quantity} stocked in.`,
          );
        }
        await tx.item.update({
          where: { id: item.id },
          data: { stockQty: item.stockQty - line.quantity },
        });
      }

      const updated = await tx.stockIn.update({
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
        paidAmount: toMoney(updated.paidAmount),
      };
    });
  }
}

@Controller('stock-in')
export class StockInController {
  constructor(private readonly stockInService: StockInService) {}

  @Get()
  list(@Query('date') date?: string) {
    return this.stockInService.list(date);
  }

  @Post()
  create(@Body() dto: CreateStockInDto) {
    return this.stockInService.create(dto);
  }

  @Post(':id/cancel')
  cancel(@Param('id', ParseIntPipe) id: number, @Body() dto: CancelDto) {
    return this.stockInService.cancel(id, dto.reason);
  }
}
