import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { ExpenseCategory, PaymentMethod, RecordStatus } from '@prisma/client';
import { IsEnum, IsNumber, IsOptional, IsString, Min } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { resolveBusinessDate, toMoney } from '../common/nepal-time';

class CreateExpenseDto {
  @IsEnum(ExpenseCategory)
  category: ExpenseCategory;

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
export class ExpensesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(date?: string) {
    const expenses = await this.prisma.expense.findMany({
      where: date ? { businessDate: date } : {},
      orderBy: { createdAt: 'desc' },
      take: 250,
    });
    return expenses.map((e) => ({ ...e, amount: toMoney(e.amount) }));
  }

  async create(dto: CreateExpenseDto) {
    const expense = await this.prisma.expense.create({
      data: {
        category: dto.category,
        amount: dto.amount,
        method: dto.method ?? PaymentMethod.CASH,
        businessDate: resolveBusinessDate(dto.businessDate),
        notes: (dto.notes || '').trim(),
      },
    });
    return { ...expense, amount: toMoney(expense.amount) };
  }

  async cancel(id: number, reason = '') {
    const expense = await this.prisma.expense.findUnique({ where: { id } });
    if (!expense) throw new NotFoundException(`Expense #${id} not found.`);
    if (expense.status === RecordStatus.CANCELLED) {
      throw new BadRequestException('This expense is already cancelled.');
    }
    const updated = await this.prisma.expense.update({
      where: { id },
      data: {
        status: RecordStatus.CANCELLED,
        cancelledAt: new Date(),
        cancelReason: reason.trim() || 'Cancelled by owner',
      },
    });
    return { ...updated, amount: toMoney(updated.amount) };
  }
}

@Controller('expenses')
export class ExpensesController {
  constructor(private readonly expensesService: ExpensesService) {}

  @Get()
  list(@Query('date') date?: string) {
    return this.expensesService.list(date);
  }

  @Post()
  create(@Body() dto: CreateExpenseDto) {
    return this.expensesService.create(dto);
  }

  @Post(':id/cancel')
  cancel(@Param('id', ParseIntPipe) id: number, @Body() dto: CancelDto) {
    return this.expensesService.cancel(id, dto.reason);
  }
}
