import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { LossReason, RecordStatus, UnitType } from '@prisma/client';
import { IsEnum, IsInt, IsOptional, IsString, Min } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { resolveBusinessDate, toMoney } from '../common/nepal-time';
import { deductItemStock, restoreItemStock } from '../common/stock.util';

class CreateLossDto {
  @IsInt()
  itemId: number;

  @IsEnum(LossReason)
  reason: LossReason;

  @IsEnum(UnitType)
  unit: UnitType;

  @IsInt()
  @Min(1)
  quantity: number;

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
export class LossesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(date?: string) {
    const items = await this.prisma.stockLoss.findMany({
      where: date ? { businessDate: date } : {},
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: {
        item: { select: { id: true, name: true, brand: true, size: true, section: true } },
      },
    });
    return items.map((l) => ({
      ...l,
      unitCost: toMoney(l.unitCost),
      totalLoss: toMoney(l.totalLoss),
    }));
  }

  async create(dto: CreateLossDto) {
    const businessDate = resolveBusinessDate(dto.businessDate);
    return this.prisma.$transaction(async (tx) => {
      const deducted = await deductItemStock(tx, dto.itemId, dto.unit, dto.quantity);
      const totalLoss = toMoney(deducted.unitCost * dto.quantity);

      const created = await tx.stockLoss.create({
        data: {
          itemId: dto.itemId,
          reason: dto.reason,
          unit: dto.unit,
          quantity: dto.quantity,
          unitCost: deducted.unitCost,
          totalLoss,
          businessDate,
          notes: (dto.notes || '').trim(),
        },
        include: {
          item: { select: { id: true, name: true, section: true } },
        },
      });
      return {
        ...created,
        unitCost: toMoney(created.unitCost),
        totalLoss: toMoney(created.totalLoss),
        openedBoxes: deducted.openedBoxes,
        openSticksLeft: deducted.openSticksAfter,
      };
    });
  }

  async cancel(id: number, reason = '') {
    return this.prisma.$transaction(async (tx) => {
      const loss = await tx.stockLoss.findUnique({ where: { id } });
      if (!loss) throw new NotFoundException(`Loss entry #${id} not found.`);
      if (loss.status === RecordStatus.CANCELLED) {
        throw new BadRequestException('This loss entry is already cancelled.');
      }

      await restoreItemStock(tx, loss.itemId, loss.unit, loss.quantity);
      const updated = await tx.stockLoss.update({
        where: { id },
        data: {
          status: RecordStatus.CANCELLED,
          cancelledAt: new Date(),
          cancelReason: reason.trim() || 'Cancelled by owner',
        },
      });
      return {
        ...updated,
        unitCost: toMoney(updated.unitCost),
        totalLoss: toMoney(updated.totalLoss),
      };
    });
  }
}

@Controller('losses')
export class LossesController {
  constructor(private readonly lossesService: LossesService) {}

  @Get()
  list(@Query('date') date?: string) {
    return this.lossesService.list(date);
  }

  @Post()
  create(@Body() dto: CreateLossDto) {
    return this.lossesService.create(dto);
  }

  @Post(':id/cancel')
  cancel(@Param('id', ParseIntPipe) id: number, @Body() dto: CancelDto) {
    return this.lossesService.cancel(id, dto.reason);
  }
}
