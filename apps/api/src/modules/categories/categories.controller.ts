import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsOptional, IsString, MaxLength } from 'class-validator';
import { Public } from '../../common/auth/public.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import { CategoriesService } from './categories.service';

class CreateCategoryDto {
  @IsString() @MaxLength(64) key!: string;
  @IsString() @MaxLength(128) label!: string;
  @IsOptional() @IsString() icon?: string;
  @IsOptional() @IsInt() position?: number;
}

class UpdateCategoryDto {
  @IsOptional() @IsString() @MaxLength(128) label?: string;
  @IsOptional() @IsString() icon?: string;
  @IsOptional() @IsInt() position?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

class CreateSubcategoryDto {
  @IsString() categoryKey!: string;
  @IsString() key!: string;
  @IsString() label!: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsInt() position?: number;
}

class UpdateSubcategoryDto {
  @IsOptional() @IsString() @MaxLength(128) label?: string;
  @IsOptional() @IsInt() position?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

@ApiTags('categories')
@Controller({ path: 'categories', version: '1' })
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  @Public()
  @ApiOperation({ summary: 'Active categories with subcategories (composer taxonomy)' })
  list() {
    return this.categories.listActive();
  }

  @Get('all')
  @Roles('PLATFORM_ADMIN')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'All categories incl. inactive (admin)' })
  listAll() {
    return this.categories.listAll();
  }

  @Post()
  @Roles('PLATFORM_ADMIN')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a category (admin)' })
  create(@Body() dto: CreateCategoryDto) {
    return this.categories.createCategory(dto);
  }

  @Patch(':id')
  @Roles('PLATFORM_ADMIN')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Edit / deactivate / reposition a category (admin)' })
  update(@Param('id') id: string, @Body() dto: UpdateCategoryDto) {
    return this.categories.updateCategory(id, dto);
  }

  @Post('subcategories')
  @Roles('PLATFORM_ADMIN')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a subcategory (admin)' })
  createSub(@Body() dto: CreateSubcategoryDto) {
    return this.categories.createSubcategory(dto);
  }

  @Patch('subcategories/:id')
  @Roles('PLATFORM_ADMIN')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Edit / deactivate / reposition a subcategory (admin)' })
  updateSub(@Param('id') id: string, @Body() dto: UpdateSubcategoryDto) {
    return this.categories.updateSubcategory(id, dto);
  }
}
