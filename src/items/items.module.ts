import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { Section, UnitType } from '@prisma/client';
import { IsBoolean, IsEnum, IsInt, IsNumber, IsOptional, IsString, Min, MinLength } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { serializeItem } from '../common/stock.util';

class CreateItemDto {
  @IsEnum(Section)
  section: Section;

  @IsString()
  @MinLength(1)
  name: string;

  @IsOptional()
  @IsString()
  brand?: string;

  @IsOptional()
  @IsString()
  size?: string;

  @IsOptional()
  @IsEnum(UnitType)
  unitType?: UnitType;

  @IsNumber()
  @Min(0)
  buyingPrice: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  sellingPrice?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  stickSellingPrice?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  lowStockThreshold?: number;
}

class UpdateItemDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @IsOptional()
  @IsString()
  brand?: string;

  @IsOptional()
  @IsString()
  size?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  buyingPrice?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  sellingPrice?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  stickSellingPrice?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  lowStockThreshold?: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

@Injectable()
export class ItemsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(section?: string, includeInactive = false, lowStockOnly = false) {
    const where: { section?: Section; active?: boolean } = {};
    if (
      section === Section.LIQUOR ||
      section === Section.CIGARETTE ||
      section === Section.SNACK
    ) {
      where.section = section;
    }
    if (!includeInactive) {
      where.active = true;
    }

    const items = await this.prisma.item.findMany({
      where,
      orderBy: [{ section: 'asc' }, { name: 'asc' }],
    });

    const serialized = items.map(serializeItem);
    return lowStockOnly ? serialized.filter((i) => i.isLowStock) : serialized;
  }

  async getOne(id: number) {
    const item = await this.prisma.item.findUnique({ where: { id } });
    if (!item) throw new NotFoundException(`Item #${id} not found.`);
    return serializeItem(item);
  }

  async create(dto: CreateItemDto) {
    const isCig = dto.section === Section.CIGARETTE;
    const isSnack = dto.section === Section.SNACK;

    let unitType: UnitType;
    if (isCig) {
      unitType = UnitType.BOX;
    } else if (isSnack) {
      unitType = UnitType.PACK;
    } else {
      unitType = dto.unitType === UnitType.CAN ? UnitType.CAN : UnitType.BOTTLE;
    }

    const sellingPrice =
      dto.sellingPrice !== undefined ? dto.sellingPrice : isCig ? 500 : undefined;
    if (sellingPrice === undefined) {
      throw new BadRequestException('Selling price is required.');
    }

    const stickSellingPrice = isCig ? (dto.stickSellingPrice ?? 25) : null;
    const sticksPerBox = isCig ? 20 : 1;
    const size = dto.size?.trim() || (isCig ? '20 sticks/box' : '');
    const lowStockThreshold = dto.lowStockThreshold ?? (isCig ? 2 : 5);

    const item = await this.prisma.item.create({
      data: {
        section: dto.section,
        name: dto.name.trim(),
        brand: (dto.brand || '').trim(),
        size,
        unitType,
        buyingPrice: dto.buyingPrice,
        sellingPrice,
        stickSellingPrice,
        sticksPerBox,
        lowStockThreshold,
      },
    });
    return serializeItem(item);
  }

  async update(id: number, dto: UpdateItemDto) {
    const existing = await this.prisma.item.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException(`Item #${id} not found.`);

    const isCig = existing.section === Section.CIGARETTE;
    const item = await this.prisma.item.update({
      where: { id },
      data: {
        name: dto.name !== undefined ? dto.name.trim() : undefined,
        brand: dto.brand !== undefined ? dto.brand.trim() : undefined,
        size: dto.size !== undefined ? dto.size.trim() : undefined,
        buyingPrice: dto.buyingPrice,
        sellingPrice: dto.sellingPrice,
        stickSellingPrice: isCig ? dto.stickSellingPrice : undefined,
        lowStockThreshold: dto.lowStockThreshold,
        active: dto.active,
      },
    });
    return serializeItem(item);
  }
}

@Controller('items')
export class ItemsController {
  constructor(private readonly itemsService: ItemsService) {}

  @Get()
  list(
    @Query('section') section?: string,
    @Query('all') all?: string,
    @Query('lowStock') lowStock?: string,
  ) {
    return this.itemsService.list(
      section?.toUpperCase(),
      all === 'true',
      lowStock === 'true',
    );
  }

  @Get(':id')
  getOne(@Param('id', ParseIntPipe) id: number) {
    return this.itemsService.getOne(id);
  }

  @Post()
  create(@Body() dto: CreateItemDto) {
    return this.itemsService.create(dto);
  }

  @Patch(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateItemDto) {
    return this.itemsService.update(id, dto);
  }
}
