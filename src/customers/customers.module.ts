import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { PaymentMethod, RecordStatus } from '@prisma/client';
import { IsBoolean, IsEnum, IsNumber, IsOptional, IsString, Min, MinLength } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { resolveBusinessDate, toMoney } from '../common/nepal-time';

class CreateCustomerDto {
  @IsString()
  @MinLength(1)
  name: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  openingBalance?: number;
}

class UpdateCustomerDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

class UdharPaymentDto {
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
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  async list(includeInactive = false) {
    const customers = await this.prisma.customer.findMany({
      where: includeInactive ? {} : { active: true },
      orderBy: { name: 'asc' },
      include: {
        sales: {
          where: { status: RecordStatus.ACTIVE, creditAmount: { gt: 0 } },
          select: { creditAmount: true },
        },
        udharPayments: {
          where: { status: RecordStatus.ACTIVE },
          select: { amount: true },
        },
      },
    });

    return customers.map((c) => {
      const opening = toMoney(c.openingBalance);
      const totalCredit = c.sales.reduce((sum, s) => sum + toMoney(s.creditAmount), 0);
      const totalPaid = c.udharPayments.reduce((sum, p) => sum + toMoney(p.amount), 0);
      const balance = toMoney(opening + totalCredit - totalPaid);
      return {
        id: c.id,
        name: c.name,
        phone: c.phone,
        notes: c.notes,
        openingBalance: opening,
        totalCredit: toMoney(totalCredit),
        totalPaid: toMoney(totalPaid),
        balance,
        active: c.active,
        createdAt: c.createdAt,
      };
    });
  }

  async getDetail(id: number) {
    const customer = await this.prisma.customer.findUnique({
      where: { id },
      include: {
        sales: {
          where: { creditAmount: { gt: 0 } },
          orderBy: { createdAt: 'desc' },
          include: {
            lines: { include: { item: { select: { name: true } } } },
          },
        },
        udharPayments: {
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    if (!customer) throw new NotFoundException(`Customer #${id} not found.`);

    const activeSales = customer.sales.filter((s) => s.status === RecordStatus.ACTIVE);
    const activePayments = customer.udharPayments.filter((p) => p.status === RecordStatus.ACTIVE);
    const opening = toMoney(customer.openingBalance);
    const totalCredit = activeSales.reduce((sum, s) => sum + toMoney(s.creditAmount), 0);
    const totalPaid = activePayments.reduce((sum, p) => sum + toMoney(p.amount), 0);

    return {
      id: customer.id,
      name: customer.name,
      phone: customer.phone,
      notes: customer.notes,
      openingBalance: opening,
      totalCredit: toMoney(totalCredit),
      totalPaid: toMoney(totalPaid),
      balance: toMoney(opening + totalCredit - totalPaid),
      active: customer.active,
      creditSales: customer.sales.map((s) => ({
        ...s,
        totalAmount: toMoney(s.totalAmount),
        cashPaid: toMoney(s.cashPaid),
        onlinePaid: toMoney(s.onlinePaid),
        creditAmount: toMoney(s.creditAmount),
        lines: s.lines.map((l) => ({
          ...l,
          unitPrice: toMoney(l.unitPrice),
          lineTotal: toMoney(l.lineTotal),
        })),
      })),
      payments: customer.udharPayments.map((p) => ({
        ...p,
        amount: toMoney(p.amount),
      })),
    };
  }

  async create(dto: CreateCustomerDto) {
    const c = await this.prisma.customer.create({
      data: {
        name: dto.name.trim(),
        phone: (dto.phone || '').trim(),
        notes: (dto.notes || '').trim(),
        openingBalance: dto.openingBalance ?? 0,
      },
    });
    return { ...c, openingBalance: toMoney(c.openingBalance), balance: toMoney(c.openingBalance) };
  }

  async update(id: number, dto: UpdateCustomerDto) {
    const exists = await this.prisma.customer.findUnique({ where: { id } });
    if (!exists) throw new NotFoundException(`Customer #${id} not found.`);
    return this.prisma.customer.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        phone: dto.phone?.trim(),
        notes: dto.notes?.trim(),
        active: dto.active,
      },
    });
  }

  async recordPayment(customerId: number, dto: UdharPaymentDto) {
    const customer = await this.prisma.customer.findUnique({ where: { id: customerId } });
    if (!customer) throw new NotFoundException(`Customer #${customerId} not found.`);

    const payment = await this.prisma.udharPayment.create({
      data: {
        customerId,
        amount: dto.amount,
        method: dto.method ?? PaymentMethod.CASH,
        businessDate: resolveBusinessDate(dto.businessDate),
        notes: (dto.notes || '').trim(),
      },
    });
    return { ...payment, amount: toMoney(payment.amount) };
  }

  async cancelPayment(paymentId: number, reason = '') {
    const payment = await this.prisma.udharPayment.findUnique({ where: { id: paymentId } });
    if (!payment) throw new NotFoundException(`Udhar payment #${paymentId} not found.`);
    if (payment.status === RecordStatus.CANCELLED) {
      throw new BadRequestException('This payment is already cancelled.');
    }
    const updated = await this.prisma.udharPayment.update({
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

@Controller('customers')
export class CustomersController {
  constructor(private readonly customersService: CustomersService) {}

  @Get()
  list(@Query('all') all?: string) {
    return this.customersService.list(all === 'true');
  }

  @Get(':id')
  detail(@Param('id', ParseIntPipe) id: number) {
    return this.customersService.getDetail(id);
  }

  @Post()
  create(@Body() dto: CreateCustomerDto) {
    return this.customersService.create(dto);
  }

  @Patch(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateCustomerDto) {
    return this.customersService.update(id, dto);
  }

  @Post(':id/payments')
  recordPayment(@Param('id', ParseIntPipe) id: number, @Body() dto: UdharPaymentDto) {
    return this.customersService.recordPayment(id, dto);
  }

  @Post('payments/:paymentId/cancel')
  cancelPayment(
    @Param('paymentId', ParseIntPipe) paymentId: number,
    @Body() dto: CancelDto,
  ) {
    return this.customersService.cancelPayment(paymentId, dto.reason);
  }
}
