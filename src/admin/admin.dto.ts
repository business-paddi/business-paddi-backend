import { Transform, Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  AuditCategory,
  AuditOutcome,
  AuditSeverity,
  BusinessStatus,
  Status,
} from '../../generated/prisma/enums';

export class AdminPageQuery {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(1000) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 30;
}
export class AdminUsersQuery extends AdminPageQuery {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(100)
  q?: string;
  @IsOptional() @IsEnum(Status) status?: Status;
}
export class AdminBusinessesQuery extends AdminPageQuery {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(100)
  q?: string;
  @IsOptional() @IsEnum(BusinessStatus) status?: BusinessStatus;
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(128) memberUserId?: string;
}
export class AdminIdParam {
  @IsString() @IsNotEmpty() @MaxLength(128) id!: string;
}
export class AdminPeriodQuery {
  @IsOptional()
  @IsDateString({ strict: true })
  @MaxLength(40)
  @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/)
  from?: string;
  @IsOptional()
  @IsDateString({ strict: true })
  @MaxLength(40)
  @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/)
  to?: string;
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(128) userId?: string;
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(128) businessId?: string;
}
export class AdminAuditQuery extends AdminPeriodQuery {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(1000) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 30;
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(200) eventType?: string;
  @IsOptional() @IsEnum(AuditCategory) category?: AuditCategory;
  @IsOptional() @IsEnum(AuditOutcome) outcome?: AuditOutcome;
  @IsOptional() @IsEnum(AuditSeverity) severity?: AuditSeverity;
}
