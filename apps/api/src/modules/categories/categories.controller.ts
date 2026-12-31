import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import { Public } from '../../common/auth/public.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { CategoriesService } from './categories.service';

class CreateCategoryDto {
  @IsString() @MaxLength(64) key!: string;
  @IsString() @MaxLength(128) label!: string;
  @IsOptional() @IsString() icon?: string;
}

class CreateSubcategoryDto {
  @IsString() categoryKey!: string;
  @IsString() key!: string;
  @IsString() label!: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

@ApiTags('categories')
@Controller({ path: 'categories', version: '1' })
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  @Public()
  @ApiOperation({ summary: 'Active categories with subcategories' })
  list() {
    return this.categories.listActive();
  }

  @Post()
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Create a category (admin)' })
  create(@Body() dto: CreateCategoryDto) {
    return this.categories.createCategory(dto);
  }

  @Post('subcategories')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Create a subcategory (admin)' })
  createSub(@Body() dto: CreateSubcategoryDto) {
    return this.categories.createSubcategory(dto);
  }
}
