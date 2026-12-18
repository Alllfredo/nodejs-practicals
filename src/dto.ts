import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';

export class CreateUserDto {
  @ApiProperty({ example: 'ivan' }) @IsString() @Length(3, 20) login: string;
  @ApiProperty({ example: 'Password123!' }) @IsString() @Length(8, 128) password: string;
  @ApiProperty({ example: '79001110101' }) @IsString() @Matches(/^\d{10,15}$/) phone: string;
  @ApiProperty({ example: 'Иван' }) @IsString() @Length(1, 100) firstName: string;
  @ApiProperty({ example: 'Иванов' }) @IsString() @Length(1, 100) lastName: string;
  @ApiPropertyOptional({ example: 'Иванович' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  middleName?: string;
  @ApiProperty({ example: 'ivan@example.test' }) @IsEmail() email: string;
}
export class UpdateUserDto extends PartialType(CreateUserDto) {}
export class LoginDto {
  @ApiProperty({ example: 'ivan' }) @IsString() @Length(3, 20) login: string;
  @ApiProperty({ example: 'Password123!' }) @IsString() @Length(1, 128) password: string;
}
export class RefreshDto {
  @ApiProperty() @IsString() refresh: string;
}
export class TransactionDto {
  @ApiProperty() @IsUUID() userId: string;
  @ApiProperty({
    example: '10000',
    description: 'Положительное целое число копеек. 10000 = 100 рублей.',
  })
  @IsString()
  @Matches(/^[1-9]\d{0,14}$/)
  amount: string;
  @ApiProperty({ enum: ['DEPOSIT', 'WITHDRAWL', 'TRANSFER'] })
  @IsIn(['DEPOSIT', 'WITHDRAWL', 'TRANSFER'])
  transactionType: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() recipient?: string;
}
