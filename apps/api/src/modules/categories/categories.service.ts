import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class CategoriesService {
  constructor(private readonly prisma: PrismaService) {}

  listActive() {
    return this.prisma.intelCategory.findMany({
      where: { isActive: true },
      orderBy: { position: 'asc' },
      include: {
        subcategories: {
          where: { isActive: true },
          select: { id: true, key: true, label: true },
          orderBy: { key: 'asc' },
        },
      },
    });
  }

  createCategory(dto: { key: string; label: string; icon?: string }) {
    return this.prisma.intelCategory.create({ data: dto });
  }

  async createSubcategory(dto: { categoryKey: string; key: string; label: string; isActive?: boolean }) {
    const category = await this.prisma.intelCategory.findUnique({ where: { key: dto.categoryKey } });
    if (!category) throw new NotFoundException(`Category '${dto.categoryKey}' not found`);
    return this.prisma.intelSubcategory.create({
      data: { categoryId: category.id, key: dto.key, label: dto.label, isActive: dto.isActive ?? true },
    });
  }
}
