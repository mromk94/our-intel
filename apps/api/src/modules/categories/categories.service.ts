import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

const SUB_SELECT = { id: true, key: true, label: true, position: true, isActive: true } as const;

@Injectable()
export class CategoriesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Public composer taxonomy — active only, ordered. */
  listActive() {
    return this.prisma.intelCategory.findMany({
      where: { isActive: true },
      orderBy: { position: 'asc' },
      include: {
        subcategories: {
          where: { isActive: true },
          select: SUB_SELECT,
          orderBy: { position: 'asc' },
        },
      },
    });
  }

  /** Admin view — everything, for management UI. */
  listAll() {
    return this.prisma.intelCategory.findMany({
      orderBy: { position: 'asc' },
      include: { subcategories: { select: SUB_SELECT, orderBy: { position: 'asc' } } },
    });
  }

  async createCategory(dto: { key: string; label: string; icon?: string; position?: number }) {
    if (dto.position == null) {
      const max = await this.prisma.intelCategory.aggregate({ _max: { position: true } });
      dto.position = (max._max.position ?? -1) + 1;
    }
    return this.prisma.intelCategory.create({ data: dto });
  }

  async updateCategory(
    id: string,
    dto: { label?: string; icon?: string; position?: number; isActive?: boolean },
  ) {
    const existing = await this.prisma.intelCategory.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Category not found');
    return this.prisma.intelCategory.update({ where: { id }, data: dto });
  }

  async createSubcategory(dto: {
    categoryKey: string; key: string; label: string; isActive?: boolean; position?: number;
  }) {
    const category = await this.prisma.intelCategory.findUnique({ where: { key: dto.categoryKey } });
    if (!category) throw new NotFoundException(`Category '${dto.categoryKey}' not found`);
    if (dto.position == null) {
      const max = await this.prisma.intelSubcategory.aggregate({
        where: { categoryId: category.id },
        _max: { position: true },
      });
      dto.position = (max._max.position ?? -1) + 1;
    }
    return this.prisma.intelSubcategory.create({
      data: {
        categoryId: category.id, key: dto.key, label: dto.label,
        isActive: dto.isActive ?? true, position: dto.position,
      },
    });
  }

  async updateSubcategory(
    id: string,
    dto: { label?: string; position?: number; isActive?: boolean },
  ) {
    const existing = await this.prisma.intelSubcategory.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Subcategory not found');
    return this.prisma.intelSubcategory.update({ where: { id }, data: dto });
  }
}
