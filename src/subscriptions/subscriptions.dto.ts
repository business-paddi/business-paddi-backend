import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { BILLING_MODES, type BillingMode } from '../referrals/plan-catalog';
import {
  normalizePseudo,
  OPT_IN_PLAN_KEYS,
  PSEUDO_PATTERN,
  WORKSPACE_LAYOUT_STYLES,
  WORKSPACE_MODULES,
  WORKSPACE_ROLES,
  type OptInPlanKey,
  type WorkspaceLayoutStyle,
  type WorkspaceModuleKey,
  type WorkspaceRole,
} from './workspace-pseudo.policy';

const trimPseudo = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? normalizePseudo(value) : value;

const trimOptional = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class PseudoAvailabilityQueryDto {
  @Transform(trimOptional)
  @IsString()
  @MinLength(1)
  @MaxLength(63)
  pseudo!: string;
}

export class SubscriptionOptInDto {
  @Transform(trimPseudo)
  @IsString()
  @Matches(PSEUDO_PATTERN, {
    message:
      'Pseudo must be 3-32 lowercase letters, numbers, or single hyphens, and start and end with a letter or number.',
  })
  pseudo!: string;

  @IsIn(OPT_IN_PLAN_KEYS)
  plan!: OptInPlanKey;

  @IsIn(BILLING_MODES)
  mode!: BillingMode;

  @IsOptional()
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @Transform(trimOptional)
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  businessId?: string | null;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{6,128}$/)
  referralCode?: string;
}

export class DedicatedWorkspaceEmployeeDto {
  @Transform(trimOptional)
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  employeeId!: string;

  @IsIn(WORKSPACE_ROLES)
  workspaceRole!: WorkspaceRole;

  @IsBoolean()
  canEdit!: boolean;
}

export class UpdateDedicatedWorkspaceDto {
  @Transform(trimOptional)
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  displayName!: string;

  @IsOptional()
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @Transform(trimOptional)
  @IsString()
  @MaxLength(240)
  tagline?: string | null;

  @Transform(trimOptional)
  @IsString()
  @Matches(/^#[0-9a-fA-F]{6}$/)
  themeColor!: string;

  @IsIn(WORKSPACE_LAYOUT_STYLES)
  layoutStyle!: WorkspaceLayoutStyle;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(4)
  @ArrayUnique()
  @IsIn(WORKSPACE_MODULES, { each: true })
  enabledModules!: WorkspaceModuleKey[];

  @IsIn(WORKSPACE_MODULES)
  landingModule!: WorkspaceModuleKey;

  @IsOptional()
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @Transform(trimOptional)
  @IsString()
  @MaxLength(280)
  announcement?: string | null;

  @IsBoolean()
  showMetrics!: boolean;

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => DedicatedWorkspaceEmployeeDto)
  allowedEmployees!: DedicatedWorkspaceEmployeeDto[];
}
