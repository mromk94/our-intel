import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';
import { Public } from '../../common/auth/public.decorator';
import { CursorQueryDto } from '../../common/pagination/cursor';
import { SearchService } from './search.service';

class SearchQueryDto extends CursorQueryDto {
  @IsString() @Length(2, 200) q!: string;
}

@ApiTags('search')
@Controller({ path: 'search', version: '1' })
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Get()
  @Public()
  @ApiOperation({ summary: 'Search reports, people and places' })
  run(@Query() q: SearchQueryDto) {
    return this.search.run(q);
  }
}
