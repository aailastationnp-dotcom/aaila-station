import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { DrawingType, RecordStatus, UnitType } from '@prisma/client';
import { IsEnum, IsInt, IsNumber, IsOptional, IsString, Min } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { resolveBusinessDate, toMoney } from '../common/nepal-time';
import { deductItemStock, restoreItemStock } from '../common/stock.util';

class CreateDrawingDto {
  @IsEnum(DrawingType)
  type: DrawingType;

  @IsOptional()
  @IsNumber()
  @Min(0.01)
  amount?: number;

  @IsOptional()
  @IsInt()
  itemId?: number;

  @IsOptional()
  @IsEnum(UnitType)
  unit?: UnitType;

  @IsOptional()
  @IsInt()
  @Min(1)
  quantity?: number;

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
export class DrawingsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(date?: string) {
    const drawings = await this.prisma.drawing.findMany({
      where: date ? { businessDate: date } : {},
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: {
        item: { select: { id: true, name: true, brand: true, size: true, section: true } },
      },
    });
    return drawings.map((d) => ({
      ...d,
      amount: toMoney(d.amount),
      unitCost: d.unitCost !== null ? toMoney(d.unitCost) : null,
    }));
  }

  async create(dto: CreateDrawingDto) {
    const businessDate = resolveBusinessDate(dto.businessDate);

    if (dto.type === DrawingType.CASH) {
      if (!dto.amount || dto.amount <= 0) {
        throw new BadRequestException('Please enter a cash amount greater than 0.');
      }
      const created = await this.prisma.drawing.create({
        data: {
          type: DrawingType.CASH,
          amount: dto.amount,
          businessDate,
          notes: (dto.notes || '').trim(),
        },
      });
      return { ...created, amount: toMoney(created.amount), unitCost: null };
    }

    // ITEM drawing
    if (!dto.itemId || !dto.unit || !dto.quantity) {
      throw new BadRequestException('Item, unit, and quantity are required for item drawing.');
    }

    return this.prisma.$transaction(async (tx) => {
      const deducted = await deductItemStock(tx, dto.itemId!, dto.unit!, dto.quantity!);
      const amount = toMoney(deducted.unitCost * dto.quantity!);

      const created = await tx.drawing.create({
        data: {
          type: DrawingType.ITEM,
          itemId: dto.itemId!,
          unit: dto.unit!,
          quantity: dto.quantity!,
          unitCost: deducted.unitCost,
          amount,
          businessDate,
          notes: (dto.notes || '').trim(),
        },
        include: {
          item: { select: { id: true, name: true, section: true } },
        },
      });

      return {
        ...created,
        amount: toMoney(created.amount),
        unitCost: toMoney(created.unitCost),
        openedBoxes: deducted.openedBoxes,
        openSticksLeft: deducted.openSticksAfter,
      };
    });
  }

  async cancel(id: number, reason = '') {
    return this.prisma.$transaction(async (tx) => {
      const drawing = await tx.drawing.findUnique({ where: { id } });
      if (!drawing) throw new NotFoundException(`Drawing #${id} not found.`);
      if (drawing.status === RecordStatus.CANCELLED) {
        throw new BadRequestException('This drawing is already cancelled.');
      }

      if (drawing.type === DrawingType.ITEM && drawing.itemId && drawing.unit && drawing.quantity) {
        await restoreItemStock(tx, drawing.itemId, drawing.unit, drawing.quantity);
      }

      const updated = await tx.drawing.update({
        where: { id },
        data: {
          status: RecordStatus.CANCELLED,
          cancelledAt: new Date(),
          cancelReason: reason.trim() || 'Cancelled by owner',
        },
      });

      return { ...updated, amount: toMoney(updated.amount) };
    });
  }
}

@Controller('drawings')
export class DrawingsController {
  constructor(private readonly drawingsService: DrawingsService) {}

  @Get()
  list(@Query('date') date?: string) {
    return this.drawingsService.list(date);
  }

  @Post()
  create(@Body() dto: CreateDrawingDto) {
    return this.drawingsService.create(dto);
  }

  @Post(':id/cancel')
  cancel(@Param('id', ParseIntPipe) id: number, @Body() dto: CancelDto) {
    return this.drawingsService.cancel(id, dto.reason);
  }
}
