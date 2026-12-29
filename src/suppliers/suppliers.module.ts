import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { PaymentMethod, RecordStatus } from '@prisma/client';
import { IsBoolean, IsEnum, IsNumber, IsOptional, IsString, Min, MinLength } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { resolveBusinessDate, toMoney } from '../common/nepal-time';
import { formatStockInLineQty } from '../stock-in/stock-in.module';

class CreateSupplierDto {
  @IsString()
  @MinLength(1)
  name: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  openingBalance?: number;
}

class UpdateSupplierDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

class SupplierPaymentDto {
  @IsNumber()
  @Min(0.01)
  amount: number;

  @IsOptional()
  @IsEnum(PaymentMethod)
  method?: PaymentMethod;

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
export class SuppliersService {
  constructor(private readonly prisma: PrismaService) {}

  async list(includeInactive = false) {
    const suppliers = await this.prisma.supplier.findMany({
      where: includeInactive ? {} : { active: true },
      orderBy: { name: 'asc' },
      include: {
        stockIns: {
          where: { status: RecordStatus.ACTIVE },
          select: { totalAmount: true, paidAmount: true },
        },
        payments: {
          where: { status: RecordStatus.ACTIVE },
          select: { amount: true },
        },
      },
    });

    return suppliers.map((s) => {
      const totalPurchased = s.stockIns.reduce((sum, si) => sum + toMoney(si.totalAmount), 0);
      const paidAtPurchase = s.stockIns.reduce((sum, si) => sum + toMoney(si.paidAmount), 0);
      const laterPaid = s.payments.reduce((sum, p) => sum + toMoney(p.amount), 0);
      const opening = toMoney(s.openingBalance);
      const totalPaid = toMoney(paidAtPurchase + laterPaid);
      const owed = toMoney(opening + totalPurchased - totalPaid);

      return {
        id: s.id,
        name: s.name,
        phone: s.phone,
        address: s.address,
        notes: s.notes,
        openingBalance: opening,
        totalPurchased: toMoney(totalPurchased),
        totalPaid,
        owed,
        active: s.active,
        createdAt: s.createdAt,
      };
    });
  }

  async getDetail(id: number) {
    const supplier = await this.prisma.supplier.findUnique({
      where: { id },
      include: {
        stockIns: {
          orderBy: { createdAt: 'desc' },
          include: {
            lines: { include: { item: { select: { id: true, name: true, section: true, unitType: true, sticksPerBox: true } } } },
          },
        },
        payments: {
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    if (!supplier) throw new NotFoundException(`Supplier #${id} not found.`);

    const activeStockIns = supplier.stockIns.filter((si) => si.status === RecordStatus.ACTIVE);
    const activePayments = supplier.payments.filter((p) => p.status === RecordStatus.ACTIVE);
    const totalPurchased = activeStockIns.reduce((sum, si) => sum + toMoney(si.totalAmount), 0);
    const paidAtPurchase = activeStockIns.reduce((sum, si) => sum + toMoney(si.paidAmount), 0);
    const laterPaid = activePayments.reduce((sum, p) => sum + toMoney(p.amount), 0);
    const opening = toMoney(supplier.openingBalance);

    return {
      id: supplier.id,
      name: supplier.name,
      phone: supplier.phone,
      address: supplier.address,
      notes: supplier.notes,
      openingBalance: opening,
      totalPurchased: toMoney(totalPurchased),
      totalPaid: toMoney(paidAtPurchase + laterPaid),
      owed: toMoney(opening + totalPurchased - paidAtPurchase - laterPaid),
      active: supplier.active,
      stockIns: supplier.stockIns.map((si) => ({
        ...si,
        totalAmount: toMoney(si.totalAmount),
        paidAmount: toMoney(si.paidAmount),
        unpaidAmount: toMoney(toMoney(si.totalAmount) - toMoney(si.paidAmount)),
        lines: si.lines.map((l) => ({
          ...l,
          buyingPrice: toMoney(l.buyingPrice),
          lineTotal: toMoney(l.lineTotal),
          qtyLabel: formatStockInLineQty(l),
        })),
      })),
      payments: supplier.payments.map((p) => ({
        ...p,
        amount: toMoney(p.amount),
      })),
    };
  }

  async create(dto: CreateSupplierDto) {
    const s = await this.prisma.supplier.create({
      data: {
        name: dto.name.trim(),
        phone: (dto.phone || '').trim(),
        address: (dto.address || '').trim(),
        notes: (dto.notes || '').trim(),
        openingBalance: dto.openingBalance ?? 0,
      },
    });
    return { ...s, openingBalance: toMoney(s.openingBalance), owed: toMoney(s.openingBalance) };
  }

  async update(id: number, dto: UpdateSupplierDto) {
    const exists = await this.prisma.supplier.findUnique({ where: { id } });
    if (!exists) throw new NotFoundException(`Supplier #${id} not found.`);
    return this.prisma.supplier.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        phone: dto.phone?.trim(),
        address: dto.address?.trim(),
        notes: dto.notes?.trim(),
        active: dto.active,
      },
    });
  }

  async recordPayment(supplierId: number, dto: SupplierPaymentDto) {
    const supplier = await this.prisma.supplier.findUnique({ where: { id: supplierId } });
    if (!supplier) throw new NotFoundException(`Supplier #${supplierId} not found.`);

    const payment = await this.prisma.supplierPayment.create({
      data: {
        supplierId,
        amount: dto.amount,
        method: dto.method ?? PaymentMethod.CASH,
        businessDate: resolveBusinessDate(dto.businessDate),
        notes: (dto.notes || '').trim(),
      },
    });
    return { ...payment, amount: toMoney(payment.amount) };
  }

  async cancelPayment(paymentId: number, reason = '') {
    const payment = await this.prisma.supplierPayment.findUnique({ where: { id: paymentId } });
    if (!payment) throw new NotFoundException(`Payment #${paymentId} not found.`);
    if (payment.status === RecordStatus.CANCELLED) {
      throw new BadRequestException('This payment is already cancelled.');
    }
    const updated = await this.prisma.supplierPayment.update({
      where: { id: paymentId },
      data: {
        status: RecordStatus.CANCELLED,
        cancelledAt: new Date(),
        cancelReason: reason.trim() || 'Cancelled by owner',
      },
    });
    return { ...updated, amount: toMoney(updated.amount) };
  }
}

@Controller('suppliers')
export class SuppliersController {
  constructor(private readonly suppliersService: SuppliersService) {}

  @Get()
  list(@Query('all') all?: string) {
    return this.suppliersService.list(all === 'true');
  }

  @Get(':id')
  detail(@Param('id', ParseIntPipe) id: number) {
    return this.suppliersService.getDetail(id);
  }

  @Post()
  create(@Body() dto: CreateSupplierDto) {
    return this.suppliersService.create(dto);
  }

  @Patch(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateSupplierDto) {
    return this.suppliersService.update(id, dto);
  }

  @Post(':id/payments')
  recordPayment(@Param('id', ParseIntPipe) id: number, @Body() dto: SupplierPaymentDto) {
    return this.suppliersService.recordPayment(id, dto);
  }

  @Post('payments/:paymentId/cancel')
  cancelPayment(
    @Param('paymentId', ParseIntPipe) paymentId: number,
    @Body() dto: CancelDto,
  ) {
    return this.suppliersService.cancelPayment(paymentId, dto.reason);
  }
}
