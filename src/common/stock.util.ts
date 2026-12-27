import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Item, Prisma, Section, UnitType } from '@prisma/client';
import { toMoney } from './nepal-time';

export interface StockDeductionResult {
  item: Item;
  unitPrice: number;
  unitCost: number;
  openedBoxes: number;
  stockQtyAfter: number;
  openSticksAfter: number;
}

export function formatStockLabel(item: {
  section: Section;
  unitType: UnitType;
  stockQty: number;
  openSticks: number;
  sticksPerBox: number;
}): string {
  if (item.section === Section.CIGARETTE) {
    const base = `${item.stockQty} box${item.stockQty === 1 ? '' : 'es'}`;
    if (item.openSticks > 0) {
      return `${base} + ${item.openSticks} stick${item.openSticks === 1 ? '' : 's'} left`;
    }
    return base;
  }
  const unit =
    item.section === Section.SNACK || item.unitType === UnitType.PACK
      ? 'pack'
      : item.unitType === UnitType.CAN
        ? 'can'
        : 'bottle';
  return `${item.stockQty} ${unit}${item.stockQty === 1 ? '' : 's'}`;
}

export function serializeItem(item: Item) {
  const isCig = item.section === Section.CIGARETTE;
  const totalSticks = isCig ? item.stockQty * item.sticksPerBox + item.openSticks : item.stockQty;
  return {
    id: item.id,
    section: item.section,
    name: item.name,
    brand: item.brand,
    size: item.size,
    unitType: item.unitType,
    buyingPrice: toMoney(item.buyingPrice),
    sellingPrice: toMoney(item.sellingPrice),
    stickSellingPrice: item.stickSellingPrice !== null ? toMoney(item.stickSellingPrice) : null,
    sticksPerBox: item.sticksPerBox,
    stockQty: item.stockQty,
    openSticks: item.openSticks,
    totalSticks,
    stockLabel: formatStockLabel(item),
    lowStockThreshold: item.lowStockThreshold,
    isLowStock: item.stockQty <= item.lowStockThreshold,
    active: item.active,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

/**
 * Locks the Item row inside a transaction, checks available stock, deducts stock
 * (opening cigarette boxes automatically when selling/removing sticks), and returns snapshots.
 */
export async function deductItemStock(
  tx: Prisma.TransactionClient,
  itemId: number,
  requestedUnit: UnitType,
  quantity: number,
): Promise<StockDeductionResult> {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new BadRequestException('Quantity must be a positive whole number.');
  }

  // Row-level lock to prevent concurrent overselling.
  await tx.$queryRaw`SELECT id FROM "Item" WHERE id = ${itemId} FOR UPDATE`;
  const item = await tx.item.findUnique({ where: { id: itemId } });
  if (!item) {
    throw new NotFoundException(`Item #${itemId} not found.`);
  }
  if (!item.active) {
    throw new BadRequestException(`"${item.name}" is inactive and cannot be used.`);
  }

  const buyingPrice = toMoney(item.buyingPrice);
  const sellingPrice = toMoney(item.sellingPrice);

  let stockQty = item.stockQty;
  let openSticks = item.openSticks;
  let openedBoxes = 0;
  let unitPrice = sellingPrice;
  let unitCost = buyingPrice;

  if (item.section === Section.LIQUOR) {
    if (requestedUnit !== UnitType.BOTTLE && requestedUnit !== UnitType.CAN) {
      throw new BadRequestException(
        `"${item.name}" is liquor and can only be sold by BOTTLE or CAN.`,
      );
    }
    if (requestedUnit !== item.unitType) {
      throw new BadRequestException(
        `"${item.name}" is stocked as ${item.unitType}. Please use ${item.unitType}.`,
      );
    }
    if (stockQty < quantity) {
      throw new BadRequestException(
        `Not enough stock for "${item.name}". Available: ${stockQty}, requested: ${quantity}.`,
      );
    }
    stockQty -= quantity;
  } else if (item.section === Section.SNACK) {
    if (requestedUnit !== UnitType.PACK) {
      throw new BadRequestException(`"${item.name}" is a snack and can only be sold by PACK.`);
    }
    if (stockQty < quantity) {
      throw new BadRequestException(
        `Not enough stock for "${item.name}". Available: ${stockQty} packs, requested: ${quantity}.`,
      );
    }
    stockQty -= quantity;
  } else {
    // CIGARETTE section
    const sticksPerBox = item.sticksPerBox || 20;
    if (requestedUnit === UnitType.BOX) {
      if (stockQty < quantity) {
        throw new BadRequestException(
          `Not enough full boxes of "${item.name}". Sealed boxes: ${stockQty}, requested: ${quantity}.`,
        );
      }
      stockQty -= quantity;
      unitPrice = sellingPrice;
      unitCost = buyingPrice;
    } else if (requestedUnit === UnitType.STICK) {
      const totalSticks = stockQty * sticksPerBox + openSticks;
      if (totalSticks < quantity) {
        throw new BadRequestException(
          `Not enough sticks of "${item.name}". Available: ${totalSticks} sticks (${stockQty} boxes + ${openSticks} open), requested: ${quantity}.`,
        );
      }
      while (openSticks < quantity) {
        stockQty -= 1;
        openSticks += sticksPerBox;
        openedBoxes += 1;
      }
      openSticks -= quantity;
      unitPrice = item.stickSellingPrice !== null ? toMoney(item.stickSellingPrice) : toMoney(sellingPrice / sticksPerBox);
      unitCost = toMoney(buyingPrice / sticksPerBox);
    } else {
      throw new BadRequestException(
        `"${item.name}" is a cigarette and can only be sold by BOX or STICK.`,
      );
    }
  }

  const updated = await tx.item.update({
    where: { id: item.id },
    data: { stockQty, openSticks },
  });

  return {
    item: updated,
    unitPrice,
    unitCost,
    openedBoxes,
    stockQtyAfter: stockQty,
    openSticksAfter: openSticks,
  };
}

/**
 * Restores stock when cancelling a Sale, StockLoss, or Item Drawing.
 * Re-seals full cigarette boxes when openSticks reaches sticksPerBox.
 */
export async function restoreItemStock(
  tx: Prisma.TransactionClient,
  itemId: number,
  unit: UnitType,
  quantity: number,
): Promise<Item> {
  await tx.$queryRaw`SELECT id FROM "Item" WHERE id = ${itemId} FOR UPDATE`;
  const item = await tx.item.findUnique({ where: { id: itemId } });
  if (!item) {
    throw new NotFoundException(`Item #${itemId} not found.`);
  }

  let stockQty = item.stockQty;
  let openSticks = item.openSticks;

  if (item.section === Section.CIGARETTE && unit === UnitType.STICK) {
    const sticksPerBox = item.sticksPerBox || 20;
    openSticks += quantity;
    while (openSticks >= sticksPerBox) {
      openSticks -= sticksPerBox;
      stockQty += 1;
    }
  } else {
    stockQty += quantity;
  }

  return tx.item.update({
    where: { id: item.id },
    data: { stockQty, openSticks },
  });
}
