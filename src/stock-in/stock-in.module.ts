import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { PaymentMethod, RecordStatus, Section, UnitType } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsEnum, IsInt, IsNumber, IsOptional, IsString, Min, ValidateNested } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { resolveBusinessDate, toMoney } from '../common/nepal-time';

class StockInLineDto {
  @IsInt()
  itemId: number;

  @IsOptional()
  @IsEnum(UnitType)
  unit?: UnitType;

  @IsInt()
  @Min(0)
  quantity: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  extraSticks?: number;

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

export function formatStockInLineQty(line: {
  quantity: number;
  extraSticks?: number;
  unit?: UnitType | null;
  item?: { section: Section; unitType: UnitType } | null;
}): string {
  const extra = line.extraSticks || 0;
  const isCig = line.item?.section === Section.CIGARETTE || line.unit === UnitType.BOX || line.unit === UnitType.STICK || extra > 0;
  if (isCig) {
    if (line.unit === UnitType.STICK && extra === 0) {
      return `${line.quantity} stick${line.quantity === 1 ? '' : 's'}`;
    }
    const parts: string[] = [];
    if (line.quantity > 0) parts.push(`${line.quantity} box${line.quantity === 1 ? '' : 'es'}`);
    if (extra > 0) parts.push(`${extra} stick${extra === 1 ? '' : 's'}`);
    return parts.join(' + ') || '0';
  }
  const u = line.unit || line.item?.unitType || UnitType.BOTTLE;
  const word = u === UnitType.CAN ? 'can' : u === UnitType.PACK ? 'pack' : 'bottle';
  return `${line.quantity} ${word}${line.quantity === 1 ? '' : 's'}`;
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
            item: {
              select: {
                id: true,
                name: true,
                brand: true,
                size: true,
                section: true,
                unitType: true,
                sticksPerBox: true,
              },
            },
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
        qtyLabel: formatStockInLineQty(l),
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
        unit: UnitType;
        quantity: number;
        extraSticks: number;
        buyingPrice: number;
        lineTotal: number;
      }> = [];

      for (const line of dto.lines) {
        await tx.$queryRaw`SELECT id FROM "Item" WHERE id = ${line.itemId} FOR UPDATE`;
        const item = await tx.item.findUnique({ where: { id: line.itemId } });
        if (!item) throw new NotFoundException(`Item #${line.itemId} not found.`);

        const buyingPrice = toMoney(line.buyingPrice);
        const isCig = item.section === Section.CIGARETTE;

        if (isCig) {
          const sticksPerBox = item.sticksPerBox || 20;
          const isSticksOnlyUnit = line.unit === UnitType.STICK;
          const extraSticks = isSticksOnlyUnit ? 0 : (line.extraSticks ?? 0);

          if (isSticksOnlyUnit) {
            if (line.quantity <= 0) {
              throw new BadRequestException(`Please enter at least 1 stick for "${item.name}".`);
            }
            const lineTotal = toMoney(buyingPrice * line.quantity);
            totalAmount += lineTotal;

            let stockQty = item.stockQty;
            let openSticks = item.openSticks + line.quantity;
            while (openSticks >= sticksPerBox) {
              openSticks -= sticksPerBox;
              stockQty += 1;
            }

            await tx.item.update({
              where: { id: item.id },
              data: {
                stockQty,
                openSticks,
                ...(buyingPrice > 0 ? { buyingPrice: toMoney(buyingPrice * sticksPerBox) } : {}),
              },
            });

            preparedLines.push({
              itemId: line.itemId,
              unit: UnitType.STICK,
              quantity: line.quantity,
              extraSticks: 0,
              buyingPrice,
              lineTotal,
            });
          } else {
            if (line.quantity <= 0 && extraSticks <= 0) {
              throw new BadRequestException(
                `Please enter boxes or sticks for "${item.name}".`,
              );
            }
            const stickBuyingPrice = toMoney(buyingPrice / sticksPerBox);
            const lineTotal = toMoney(buyingPrice * line.quantity + stickBuyingPrice * extraSticks);
            totalAmount += lineTotal;

            let stockQty = item.stockQty + line.quantity;
            let openSticks = item.openSticks + extraSticks;
            while (openSticks >= sticksPerBox) {
              openSticks -= sticksPerBox;
              stockQty += 1;
            }

            await tx.item.update({
              where: { id: item.id },
              data: {
                stockQty,
                openSticks,
                ...(buyingPrice > 0 ? { buyingPrice } : {}),
              },
            });

            preparedLines.push({
              itemId: line.itemId,
              unit: UnitType.BOX,
              quantity: line.quantity,
              extraSticks,
              buyingPrice,
              lineTotal,
            });
          }
        } else {
          if (line.quantity <= 0) {
            throw new BadRequestException(`Quantity must be at least 1 for "${item.name}".`);
          }
          const lineTotal = toMoney(buyingPrice * line.quantity);
          totalAmount += lineTotal;

          preparedLines.push({
            itemId: line.itemId,
            unit: item.unitType,
            quantity: line.quantity,
            extraSticks: 0,
            buyingPrice,
            lineTotal,
          });

          await tx.item.update({
            where: { id: item.id },
            data: {
              stockQty: item.stockQty + line.quantity,
              ...(buyingPrice > 0 ? { buyingPrice } : {}),
            },
          });
        }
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
            include: {
              item: {
                select: { id: true, name: true, section: true, unitType: true, sticksPerBox: true },
              },
            },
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
          qtyLabel: formatStockInLineQty(l),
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

        if (item.section === Section.CIGARETTE) {
          const sticksPerBox = item.sticksPerBox || 20;
          const removeSticks =
            line.unit === UnitType.STICK
              ? line.quantity
              : line.quantity * sticksPerBox + (line.extraSticks || 0);
          const totalAvailable = item.stockQty * sticksPerBox + item.openSticks;
          if (totalAvailable < removeSticks) {
            throw new BadRequestException(
              `Cannot cancel: "${item.name}" only has ${item.stockQty} box + ${item.openSticks} stick left, less than what was stocked in.`,
            );
          }
          const remaining = totalAvailable - removeSticks;
          await tx.item.update({
            where: { id: item.id },
            data: {
              stockQty: Math.floor(remaining / sticksPerBox),
              openSticks: remaining % sticksPerBox,
            },
          });
        } else {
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
